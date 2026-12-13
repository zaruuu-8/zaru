import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import type {
  AIProvider,
  AIStreamEvent,
  ProviderContext,
  TextGenerationRequest
} from "@zaru/ai-core";
import { ZaruError, nowIso, type ProviderStatus } from "@zaru/shared";
import { ZARU_SYSTEM_PROMPT, buildTranscriptPrompt } from "./prompt.js";

export const CLAUDE_INSTALL_HINT =
  "Install the Claude Code CLI (curl -fsSL https://claude.ai/install.sh | bash), then run `claude` once and sign in with /login.";

const DEFAULT_TIMEOUT_MS = 180_000;
const STDERR_TAIL_BYTES = 4_096;

/**
 * Variables that would switch the CLI away from the user's subscription
 * (metered API key) or confuse it into thinking it runs nested in another session.
 */
const STRIPPED_ENV = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "CLAUDECODE",
  "CLAUDE_CODE_ENTRYPOINT",
  "ELECTRON_RUN_AS_NODE"
];

export interface ClaudeCodeProviderOptions {
  /** Explicit path to the `claude` binary. Otherwise it is resolved from well-known locations. */
  binaryPath?: string | undefined;
  /** Empty folder the CLI runs in, so no project CLAUDE.md or settings leak into chat. */
  workingDirectory: string;
  getModel?: () => string;
  timeoutMs?: number;
}

interface ClaudeStreamLine {
  type?: string;
  subtype?: string;
  model?: string;
  error?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  duration_ms?: number;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  event?: { type?: string; delta?: { type?: string; text?: string } };
  message?: { model?: string; content?: Array<{ type?: string; text?: string }> };
}

export class ClaudeCodeProvider implements AIProvider {
  id = "claudeCode";
  capabilities = {
    streamingText: true,
    realtimeVoice: false,
    imageGeneration: false,
    embeddings: false,
    webSearch: false
  };

  constructor(private readonly options: ClaudeCodeProviderOptions) {}

  get model(): string {
    return this.options.getModel?.() ?? "sonnet";
  }

  resolveBinary(): string | undefined {
    return resolveClaudeBinary(this.options.binaryPath);
  }

  async *streamText(
    request: TextGenerationRequest,
    context: ProviderContext
  ): AsyncIterable<AIStreamEvent> {
    const binary = this.resolveBinary();
    if (!binary) throw new ZaruError("PROVIDER_NOT_CONFIGURED", CLAUDE_INSTALL_HINT);
    if (context.signal?.aborted) return;
    fs.mkdirSync(this.options.workingDirectory, { recursive: true });

    yield { type: "state", state: "thinking" };
    const child = spawn(binary, buildClaudeArgs(request.model ?? this.model), {
      cwd: this.options.workingDirectory,
      env: claudeEnv(),
      stdio: ["pipe", "pipe", "pipe"]
    });

    let spawnError: Error | undefined;
    let stderrTail = "";
    let timedOut = false;
    const exit = new Promise<number | null>((resolve) => {
      child.once("close", (code) => resolve(code));
      child.once("error", (error) => {
        spawnError = error;
        resolve(null);
      });
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-STDERR_TAIL_BYTES);
    });
    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    // Closing the reader ends the loop even if a grandchild still holds stdout open.
    const stop = () => {
      terminate(child);
      lines.close();
    };
    context.signal?.addEventListener("abort", stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, this.options.timeoutMs ?? DEFAULT_TIMEOUT_MS);

    // The prompt goes through stdin: history and Vault excerpts can be long.
    child.stdin.on("error", () => undefined);
    child.stdin.end(buildTranscriptPrompt(request));

    let model = request.model ?? this.model;
    let streamedSinceLastMessage = false;
    let receivedText = false;
    let failure: ZaruError | undefined;
    let result: ClaudeStreamLine | undefined;

    try {
      for await (const raw of lines) {
        const line = parseLine(raw);
        if (!line) continue;
        if (line.type === "system" && line.subtype === "init" && line.model) model = line.model;
        if (line.type === "stream_event") {
          const delta = line.event?.delta;
          if (
            line.event?.type === "content_block_delta" &&
            delta?.type === "text_delta" &&
            delta.text
          ) {
            if (!receivedText) yield { type: "state", state: "speaking" };
            streamedSinceLastMessage = true;
            receivedText = true;
            yield { type: "textDelta", text: delta.text };
          }
        }
        if (line.type === "assistant") {
          if (line.error) {
            failure = mapClaudeError(line.error, messageText(line));
            continue;
          }
          // Without partial chunks for this message, emit the whole text once.
          if (!streamedSinceLastMessage) {
            const text = messageText(line);
            if (text) {
              receivedText = true;
              yield { type: "textDelta", text };
            }
          }
          streamedSinceLastMessage = false;
        }
        if (line.type === "result") result = line;
      }
      if (context.signal?.aborted) return;
      if (timedOut) {
        throw new ZaruError("UNKNOWN", "Claude Code did not finish in time and was stopped.");
      }
      const code = await exit;
      if (spawnError) {
        throw new ZaruError(
          "PROVIDER_NOT_CONFIGURED",
          `Claude Code could not start (${spawnError.message}). ${CLAUDE_INSTALL_HINT}`
        );
      }
      if (result?.is_error || failure) {
        throw failure ?? mapClaudeError(undefined, result?.result ?? "");
      }
      if (code !== 0 && !receivedText) {
        throw new ZaruError(
          "UNKNOWN",
          `Claude Code exited with code ${code ?? "unknown"}. ${stderrTail.trim()}`.trim()
        );
      }
      if (!receivedText) throw new ZaruError("UNKNOWN", "Claude Code returned an empty response.");
      yield {
        type: "usage",
        provider: this.id,
        model,
        ...usageFields(result)
      };
      yield { type: "done", summary: "Claude Code response completed." };
    } finally {
      clearTimeout(timer);
      context.signal?.removeEventListener("abort", stop);
      lines.close();
      if (child.exitCode === null && child.signalCode === null) terminate(child);
    }
  }

  async status(): Promise<ProviderStatus> {
    const base = { id: "claudeCode" as const, label: "Claude Code", model: this.model };
    const binary = this.resolveBinary();
    if (!binary) {
      return { ...base, available: false, detail: CLAUDE_INSTALL_HINT, checkedAt: nowIso() };
    }
    try {
      const output = await runQuick(binary, ["auth", "status", "--json"], 8_000);
      const auth = JSON.parse(output) as { loggedIn?: boolean; authMethod?: string };
      if (!auth.loggedIn) {
        return {
          ...base,
          binaryPath: binary,
          available: false,
          detail: "Claude Code is installed but not signed in. Run `claude` and use /login.",
          checkedAt: nowIso()
        };
      }
      return {
        ...base,
        binaryPath: binary,
        available: true,
        detail: `Signed in via ${auth.authMethod ?? "subscription"}.`,
        checkedAt: nowIso()
      };
    } catch (error) {
      return {
        ...base,
        binaryPath: binary,
        available: false,
        detail: `Could not check Claude Code sign-in: ${error instanceof Error ? error.message : String(error)}`,
        checkedAt: nowIso()
      };
    }
  }

  /**
   * One non-streaming answer with a task-specific system prompt (e.g. turn a spoken
   * evening review into JSON). No tools, one turn, nothing saved.
   */
  async complete(
    prompt: string,
    systemPrompt: string,
    timeoutMs = 90_000
  ): Promise<{ text: string; costUsd?: number }> {
    const binary = this.resolveBinary();
    if (!binary) throw new ZaruError("PROVIDER_NOT_CONFIGURED", CLAUDE_INSTALL_HINT);
    fs.mkdirSync(this.options.workingDirectory, { recursive: true });
    const args = buildClaudeArgs(this.model).map((arg, index, all) =>
      all[index - 1] === "--system-prompt" ? systemPrompt : arg === "stream-json" ? "json" : arg
    );
    const output = await new Promise<string>((resolve, reject) => {
      // With --verbose, json output becomes the whole message log instead of one result.
      const flags = args.filter((arg) => arg !== "--include-partial-messages" && arg !== "--verbose");
      const child = spawn(binary, flags, {
        cwd: this.options.workingDirectory,
        env: claudeEnv(),
        stdio: ["pipe", "pipe", "pipe"]
      });
      let stdout = "";
      const timer = setTimeout(() => {
        terminate(child);
        reject(new ZaruError("UNKNOWN", "Claude Code did not answer in time."));
      }, timeoutMs);
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.once("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.once("close", () => {
        clearTimeout(timer);
        resolve(stdout);
      });
      child.stdin.on("error", () => undefined);
      child.stdin.end(prompt);
    });
    const result = parseLine(output.trim().split("\n").at(-1) ?? "");
    if (!result || result.is_error) throw mapClaudeError(result?.error, result?.result ?? output);
    return {
      text: result.result ?? "",
      ...(result.total_cost_usd !== undefined ? { costUsd: result.total_cost_usd } : {})
    };
  }
}

export function buildClaudeArgs(model: string): string[] {
  return [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--model",
    model,
    "--system-prompt",
    ZARU_SYSTEM_PROMPT,
    // Plain chat: no tools, no MCP servers, no user hooks, one turn, nothing saved.
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--max-turns",
    "1",
    "--no-session-persistence"
  ];
}

export function resolveClaudeBinary(explicit?: string): string | undefined {
  const home = os.homedir();
  const candidates = [
    explicit,
    process.env.CLAUDE_CODE_BINARY,
    path.join(home, ".local/bin/claude"),
    path.join(home, ".claude/local/claude"),
    "/opt/homebrew/bin/claude",
    "/usr/local/bin/claude",
    path.join(home, ".npm-global/bin/claude"),
    path.join(home, ".bun/bin/claude"),
    ...(process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "claude"))
  ];
  return candidates.find((candidate) => candidate && isExecutable(candidate));
}

function isExecutable(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function claudeEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of STRIPPED_ENV) delete env[key];
  // Apps started from Finder get a minimal PATH.
  const extra = [path.join(os.homedir(), ".local/bin"), "/opt/homebrew/bin", "/usr/local/bin"];
  env.PATH = [...new Set([...(env.PATH ?? "").split(path.delimiter), ...extra])]
    .filter(Boolean)
    .join(path.delimiter);
  return env;
}

export function terminate(child: ReturnType<typeof spawn>): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 2_000).unref();
}

function parseLine(raw: string): ClaudeStreamLine | undefined {
  if (!raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as ClaudeStreamLine;
  } catch {
    return undefined;
  }
}

function messageText(line: ClaudeStreamLine): string {
  return (line.message?.content ?? [])
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text)
    .join("");
}

function usageFields(result: ClaudeStreamLine | undefined) {
  const usage = result?.usage;
  const fields: {
    inputTokens?: number;
    outputTokens?: number;
    costUsd?: number;
    durationMs?: number;
  } = {};
  if (usage) {
    fields.inputTokens =
      (usage.input_tokens ?? 0) +
      (usage.cache_read_input_tokens ?? 0) +
      (usage.cache_creation_input_tokens ?? 0);
    if (usage.output_tokens !== undefined) fields.outputTokens = usage.output_tokens;
  }
  if (result?.total_cost_usd !== undefined) fields.costUsd = result.total_cost_usd;
  if (result?.duration_ms !== undefined) fields.durationMs = result.duration_ms;
  return fields;
}

export function mapClaudeError(kind: string | undefined, text: string): ZaruError {
  const detail = text.trim();
  if (kind === "authentication_failed" || /not logged in|\/login|authenticat/i.test(detail)) {
    return new ZaruError(
      "PROVIDER_AUTH_FAILED",
      "Claude Code is not signed in. Run `claude` in Terminal and use /login with your Claude subscription."
    );
  }
  if (kind === "rate_limit" || /rate limit|usage limit|limit reached|credit|quota/i.test(detail)) {
    return new ZaruError(
      "RATE_LIMITED",
      `Claude subscription limit reached. ${detail || "Try again later."}`.trim()
    );
  }
  return new ZaruError("UNKNOWN", detail || `Claude Code failed (${kind ?? "unknown error"}).`);
}

function runQuick(binary: string, args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { env: claudeEnv(), stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    const timer = setTimeout(() => {
      terminate(child);
      reject(new Error("timed out"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (stdout += chunk));
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", () => {
      clearTimeout(timer);
      resolve(stdout);
    });
  });
}
