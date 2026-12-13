import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AIStreamEvent, TextGenerationRequest } from "@zaru/ai-core";
import { ClaudeCodeProvider } from "./claudeCodeProvider.js";
import { OllamaProvider } from "./ollamaProvider.js";

const roots: string[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.ANTHROPIC_API_KEY;
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const request: TextGenerationRequest = {
  conversationId: "c1",
  input: "Что у меня на сегодня?",
  taskClass: "normalConversation",
  history: [
    { role: "user", content: "Привет" },
    { role: "assistant", content: "Здравствуйте" }
  ],
  context: [{ title: "Plan", path: "Daily/today.md", excerpt: "Сдать курсовую" }]
};

async function collect(stream: AsyncIterable<AIStreamEvent>) {
  const events: AIStreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

/** Fake `claude` that records argv, stdin and env, then prints the given JSONL. */
async function fakeClaude(lines: object[], extra = "") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-claude-"));
  roots.push(root);
  const fixture = path.join(root, "out.jsonl");
  await fs.writeFile(fixture, lines.map((line) => JSON.stringify(line)).join("\n") + "\n");
  const binary = path.join(root, "claude");
  await fs.writeFile(
    binary,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$@" > "${root}/args.txt"`,
      `cat > "${root}/stdin.txt"`,
      `printf '%s' "\${ANTHROPIC_API_KEY:-unset}" > "${root}/key.txt"`,
      extra,
      `cat "${fixture}"`
    ].join("\n"),
    { mode: 0o755 }
  );
  const provider = new ClaudeCodeProvider({
    binaryPath: binary,
    workingDirectory: path.join(root, "workspace"),
    getModel: () => "sonnet"
  });
  return { root, provider };
}

const delta = (text: string) => ({
  type: "stream_event",
  event: { type: "content_block_delta", delta: { type: "text_delta", text } }
});

describe("ClaudeCodeProvider", () => {
  it("streams text deltas, passes context via stdin and stays on the subscription", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-should-not-leak";
    const { root, provider } = await fakeClaude([
      { type: "system", subtype: "init", model: "claude-sonnet-5-5" },
      delta("Сегодня "),
      delta("курсовая."),
      {
        type: "assistant",
        message: { content: [{ type: "text", text: "Сегодня курсовая." }] }
      },
      {
        type: "result",
        subtype: "success",
        is_error: false,
        result: "Сегодня курсовая.",
        total_cost_usd: 0.0123,
        duration_ms: 2100,
        usage: { input_tokens: 40, cache_read_input_tokens: 10, output_tokens: 7 }
      }
    ]);

    const events = await collect(provider.streamText(request, { demoMode: false }));
    const text = events
      .filter((event) => event.type === "textDelta")
      .map((event) => (event.type === "textDelta" ? event.text : ""))
      .join("");
    expect(text).toBe("Сегодня курсовая.");
    expect(events.at(-2)).toMatchObject({
      type: "usage",
      model: "claude-sonnet-5-5",
      inputTokens: 50,
      outputTokens: 7,
      costUsd: 0.0123
    });
    expect(events.at(-1)).toMatchObject({ type: "done" });

    const args = (await fs.readFile(path.join(root, "args.txt"), "utf8")).split("\n");
    expect(args).toEqual(expect.arrayContaining(["-p", "stream-json", "--no-session-persistence"]));
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    const stdin = await fs.readFile(path.join(root, "stdin.txt"), "utf8");
    expect(stdin).toContain("[Vault: Daily/today.md]");
    expect(stdin).toContain("<current_message>\nЧто у меня на сегодня?");
    expect(await fs.readFile(path.join(root, "key.txt"), "utf8")).toBe("unset");
  });

  it("falls back to the full assistant message when no partial chunks arrive", async () => {
    const { provider } = await fakeClaude([
      { type: "assistant", message: { content: [{ type: "text", text: "Готово." }] } },
      { type: "result", is_error: false, result: "Готово." }
    ]);
    const events = await collect(provider.streamText(request, { demoMode: false }));
    expect(events).toContainEqual({ type: "textDelta", text: "Готово." });
  });

  it("explains how to sign in when the CLI is logged out", async () => {
    const { provider } = await fakeClaude([
      {
        type: "assistant",
        error: "authentication_failed",
        message: { content: [{ type: "text", text: "Not logged in · Please run /login" }] }
      },
      { type: "result", is_error: true, result: "Not logged in · Please run /login" }
    ]);
    await expect(collect(provider.streamText(request, { demoMode: false }))).rejects.toMatchObject(
      { code: "PROVIDER_AUTH_FAILED" }
    );
  });

  it("stops the CLI process when the user cancels", async () => {
    const { provider } = await fakeClaude([delta("late")], "sleep 5");
    const controller = new AbortController();
    const started = Date.now();
    setTimeout(() => controller.abort(), 150);
    const events = await collect(
      provider.streamText(request, { demoMode: false, signal: controller.signal })
    );
    expect(Date.now() - started).toBeLessThan(4_000);
    expect(events.some((event) => event.type === "textDelta")).toBe(false);
  });

  it("reports a missing CLI with install instructions", async () => {
    const provider = new ClaudeCodeProvider({
      binaryPath: "/nonexistent/claude",
      workingDirectory: os.tmpdir()
    });
    vi.spyOn(provider, "resolveBinary").mockReturnValue(undefined);
    await expect(collect(provider.streamText(request, { demoMode: false }))).rejects.toMatchObject(
      { code: "PROVIDER_NOT_CONFIGURED" }
    );
    expect((await provider.status()).available).toBe(false);
  });
});

describe("OllamaProvider", () => {
  it("streams NDJSON chat chunks from the local server", async () => {
    const body = [
      { message: { content: "При" } },
      { message: { content: "вет" } },
      { done: true, prompt_eval_count: 30, eval_count: 2, total_duration: 5e8 }
    ]
      .map((chunk) => JSON.stringify(chunk))
      .join("\n");
    const fetchMock = vi.fn(async () => new Response(body, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const provider = new OllamaProvider({ baseUrl: "127.0.0.1:11434", getModel: () => "qwen2.5:7b" });

    const events = await collect(provider.streamText(request, { demoMode: false }));
    expect(events.filter((event) => event.type === "textDelta")).toHaveLength(2);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "usage", inputTokens: 30, outputTokens: 2, durationMs: 500 })
    );
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:11434/api/chat");
    const sent = JSON.parse(String(init.body)) as { messages: Array<{ role: string }> };
    expect(sent.messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user"
    ]);
  });

  it("is unavailable until the configured model is pulled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ models: [{ name: "llama3.2:latest" }] }))
    );
    expect((await new OllamaProvider({ getModel: () => "llama3.2" }).status()).available).toBe(true);
    expect((await new OllamaProvider({ getModel: () => "qwen2.5:7b" }).status()).available).toBe(
      false
    );
  });
});
