// @vitest-environment node
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { afterEach, describe, expect, it } from "vitest";
import { LocalBridge, type BridgeInfo } from "./localBridge.js";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function startBridge(handler = async (tool: string, args: Record<string, unknown>) => `${tool}:${JSON.stringify(args)}`) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-bridge-"));
  const bridge = new LocalBridge(dir, handler);
  const info = await bridge.start();
  cleanups.push(async () => {
    await bridge.stop();
    await fs.rm(dir, { recursive: true, force: true });
  });
  return { dir, bridge, info };
}

const post = (info: BridgeInfo, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`http://127.0.0.1:${info.port}/tool`, {
    method: "POST",
    headers: { authorization: `Bearer ${info.token}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body)
  });

describe("local bridge", () => {
  it("answers only with the token, never to web pages, and keeps the token file private", async () => {
    const { bridge, info } = await startBridge();
    const stat = await fs.stat(bridge.file);
    expect(stat.mode & 0o777).toBe(0o600);
    expect(JSON.parse(await fs.readFile(bridge.file, "utf8")).port).toBe(info.port);

    const ok = await post(info, { tool: "search", args: { query: "kai" } });
    expect(await ok.json()).toEqual({ text: 'search:{"query":"kai"}' });
    expect((await post({ ...info, token: "wrong" }, { tool: "search" })).status).toBe(401);
    expect((await post(info, { tool: "search" }, { origin: "https://evil.example" })).status).toBe(403);
    await bridge.stop();
    await expect(fs.access(bridge.file)).rejects.toThrow();
  });

  it("serves Claude Code through the MCP script", async () => {
    const { bridge } = await startBridge(async (tool, args) => (tool === "ask" ? `Zaru: ${String(args.message)}` : "ok"));
    const script = path.resolve(__dirname, "../../../native/mcp/zaru-mcp.mjs");
    const child = spawn(process.execPath, [script], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", ZARU_BRIDGE_FILE: bridge.file, ZARU_NO_LAUNCH: "1" },
      stdio: ["pipe", "pipe", "inherit"]
    });
    cleanups.push(async () => void child.kill());
    const replies = new Map<number, Record<string, unknown>>();
    const waiters = new Map<number, (value: Record<string, unknown>) => void>();
    readline.createInterface({ input: child.stdout! }).on("line", (line) => {
      const message = JSON.parse(line) as { id: number };
      replies.set(message.id, message);
      waiters.get(message.id)?.(message);
    });
    const call = (id: number, method: string, params: unknown = {}) =>
      new Promise<Record<string, unknown>>((resolve) => {
        waiters.set(id, resolve);
        child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    const init = (await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } })) as {
      result: { serverInfo: { name: string } };
    };
    expect(init.result.serverInfo.name).toBe("zaru");
    child.stdin!.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`);
    const list = (await call(2, "tools/list")) as { result: { tools: Array<{ name: string; bridge?: string }> } };
    expect(list.result.tools.map((tool) => tool.name)).toContain("zaru_ask");
    expect(list.result.tools[0]!.bridge).toBeUndefined();
    const answer = (await call(3, "tools/call", { name: "zaru_ask", arguments: { message: "напомни в 10" } })) as {
      result: { content: Array<{ text: string }> };
    };
    expect(answer.result.content[0]!.text).toBe("Zaru: напомни в 10");
    const unknown = (await call(4, "nope")) as { error: { code: number } };
    expect(unknown.error.code).toBe(-32601);
  });
});
