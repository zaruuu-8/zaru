import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  CLAUDE_CODE,
  CODEX,
  importSummary,
  importThreads,
  type ChatMessage,
  type ChatThread,
  type ImportDeps,
  type ImportResult
} from "./chatgptImport.js";
import { importChatgptMemory, type MemorySource } from "./saveText.js";

/**
 * Local coding-assistant history into the Vault, the same way as ChatGPT exports:
 * - Claude Code sessions (~/.claude/projects/<folder>/<session>.jsonl);
 * - Codex threads (~/.codex: state_5.sqlite for titles, thread_history_1.sqlite for messages);
 * - what both assistants remember about the user (Codex memories, Claude Code memory folders).
 * Only what the user wrote and the assistant answered is kept: no tool calls, file dumps or reasoning.
 * Zaru's own engine runs and temporary scratch sessions are skipped.
 */

export interface SessionPaths {
  claudeProjects: string;
  codexHome: string;
}

export function defaultSessionPaths(home = os.homedir()): SessionPaths {
  return { claudeProjects: path.join(home, ".claude", "projects"), codexHome: path.join(home, ".codex") };
}

/** Folders of sessions Zaru started itself, or throwaway ones. */
const SKIP_CLAUDE_DIR = /^-private-|^-tmp-|-Library-Application-Support--zaru-desktop|-claude-spares-/;

/** Working folders of Zaru's own engine runs and of scratch sessions. */
export function isScratchFolder(cwd: string | undefined): boolean {
  return !!cwd && (/\/Library\/Application Support\/@zaru\//.test(cwd) || /^\/(?:private\/)?tmp\//.test(cwd) || /\/\.claude\/spares\//.test(cwd));
}

const NOISE_PREFIX =
  /^(?:<command-name>|<command-message>|<local-command-|<task-notification>|<bash-input>|<bash-stdout>|Caveat: |This session is being continued from a previous conversation|<environment_context>|<user_instructions>|<permissions|# AGENTS\.md|<turn_aborted>|\[Request interrupted)/;

/** User text without injected reminders; pasted blocks shortened. */
export function cleanUserText(raw: string): string {
  let text = raw
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<pasted_content[^>]*>([\s\S]*?)<\/pasted_content>/g, (_, body: string) => {
      const inner = body.trim();
      return inner.length > 1_500 ? `\n[вставленный текст]\n${inner.slice(0, 1_500)}…\n` : `\n${inner}\n`;
    });
  // Codex wraps the request: «# Files mentioned by the user … ## My request for Codex:»
  const marker = text.indexOf("## My request for Codex:");
  if (marker >= 0) text = text.slice(marker + "## My request for Codex:".length);
  text = text.trim();
  if (!text || NOISE_PREFIX.test(text)) return "";
  return text;
}

function blocksText(content: unknown, type: "text" | "output_text" | "input_text" = "text"): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((block): block is { type: string; text: string } => {
      const value = block as { type?: unknown; text?: unknown };
      return (value.type === type || value.type === "text") && typeof value.text === "string";
    })
    .map((block) => block.text)
    .join("\n");
}

function push(messages: ChatMessage[], role: ChatMessage["role"], text: string, at?: number): void {
  if (!text.trim()) return;
  const last = messages.at(-1);
  // Assistants answer in several pieces between tool calls: one message per turn reads better.
  if (last && last.role === role && role === "assistant") {
    last.text = `${last.text}\n\n${text.trim()}`;
    return;
  }
  messages.push({ role, text: text.trim(), ...(at ? { at } : {}) });
}

// ---- Claude Code -------------------------------------------------------------------------

export async function readClaudeSession(file: string): Promise<ChatThread | undefined> {
  const messages: ChatMessage[] = [];
  let title = "";
  let fallbackTitle = "";
  let cwd: string | undefined;
  let first = 0;
  let last = 0;
  const lines = readline.createInterface({ input: createReadStream(file, "utf8"), crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.startsWith("{")) continue;
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    const type = record.type;
    if (type === "custom-title" && typeof record.customTitle === "string") title = record.customTitle;
    if (type === "summary" && typeof record.summary === "string" && !fallbackTitle) fallbackTitle = record.summary;
    if (type !== "user" && type !== "assistant") continue;
    if (record.isSidechain || record.isMeta || record.isCompactSummary) continue;
    const at = typeof record.timestamp === "string" ? Date.parse(record.timestamp) : NaN;
    if (Number.isFinite(at)) {
      first ||= at;
      last = at;
    }
    if (!cwd && typeof record.cwd === "string") cwd = record.cwd;
    const message = record.message as { content?: unknown } | undefined;
    if (type === "user") {
      const text = cleanUserText(blocksText(message?.content));
      if (text) push(messages, "user", text, Number.isFinite(at) ? at : undefined);
    } else {
      push(messages, "assistant", blocksText(message?.content), Number.isFinite(at) ? at : undefined);
    }
  }
  if (!messages.some((message) => message.role === "user")) return undefined;
  const firstUser = messages.find((message) => message.role === "user")!.text;
  return {
    id: path.basename(file, ".jsonl"),
    title: (title || fallbackTitle || firstUser.replace(/\s+/g, " ").slice(0, 60)).trim(),
    created: first,
    updated: last || first,
    ...(cwd ? { cwd } : {}),
    messages
  };
}

export async function readClaudeSessions(paths: SessionPaths): Promise<ChatThread[]> {
  const dirs = await fs.readdir(paths.claudeProjects).catch(() => [] as string[]);
  const threads: ChatThread[] = [];
  for (const dir of dirs) {
    if (SKIP_CLAUDE_DIR.test(dir)) continue;
    const folder = path.join(paths.claudeProjects, dir);
    const files = await fs.readdir(folder).catch(() => [] as string[]);
    for (const name of files) {
      if (!name.endsWith(".jsonl")) continue;
      const thread = await readClaudeSession(path.join(folder, name)).catch(() => undefined);
      if (thread && !isScratchFolder(thread.cwd)) threads.push(thread);
    }
  }
  return threads;
}

// ---- Codex -------------------------------------------------------------------------------

function sqliteJson(db: string, sql: string): Promise<Array<Record<string, unknown>>> {
  return new Promise((resolve, reject) => {
    // immutable: read without touching Codex's locks (it may be running).
    execFile(
      "/usr/bin/sqlite3",
      ["-json", `file:${db}?immutable=1`, sql],
      { maxBuffer: 1_500_000_000, timeout: 5 * 60_000 },
      (error, stdout) => {
        if (error) return reject(error);
        const text = String(stdout).trim();
        resolve(text ? (JSON.parse(text) as Array<Record<string, unknown>>) : []);
      }
    );
  });
}

export async function readCodexThreads(paths: SessionPaths): Promise<ChatThread[]> {
  const state = path.join(paths.codexHome, "state_5.sqlite");
  const history = path.join(paths.codexHome, "thread_history_1.sqlite");
  if (!(await fs.stat(state).catch(() => undefined)) || !(await fs.stat(history).catch(() => undefined))) return [];
  const rows = await sqliteJson(
    state,
    "select id, title, name, cwd, created_at_ms, updated_at_ms, source, thread_source from threads where archived = 0"
  );
  const threads = new Map<string, ChatThread>();
  for (const row of rows) {
    const source = String(row.source ?? "");
    const threadSource = String(row.thread_source ?? "");
    // Guardian reviews and sub-agents are Codex talking to itself.
    if (source.startsWith("{") || threadSource === "guardian_review" || threadSource === "subagent") continue;
    if (isScratchFolder(row.cwd ? String(row.cwd) : undefined)) continue;
    const created = Number(row.created_at_ms) || 0;
    threads.set(String(row.id), {
      id: String(row.id),
      title: String(row.name || row.title || "").trim(),
      created,
      updated: Number(row.updated_at_ms) || created,
      ...(row.cwd ? { cwd: String(row.cwd) } : {}),
      messages: []
    });
  }
  if (!threads.size) return [];
  const items = await sqliteJson(
    history,
    "select thread_id, created_at_ms, item_type, item_json from thread_items where item_type in ('userMessage','agentMessage') order by thread_id, rollout_ordinal"
  );
  for (const item of items) {
    const thread = threads.get(String(item.thread_id));
    if (!thread) continue;
    let value: { content?: unknown; text?: unknown };
    try {
      value = JSON.parse(String(item.item_json)) as { content?: unknown; text?: unknown };
    } catch {
      continue;
    }
    const at = Number(item.created_at_ms) || undefined;
    if (item.item_type === "userMessage") {
      const text = cleanUserText(blocksText(value.content));
      if (text) push(thread.messages, "user", text, at);
    } else if (typeof value.text === "string") {
      push(thread.messages, "assistant", value.text, at);
    }
  }
  return [...threads.values()].flatMap((thread) => {
    const firstUser = thread.messages.find((message) => message.role === "user");
    if (!firstUser) return [];
    if (!thread.title) thread.title = firstUser.text.replace(/\s+/g, " ").slice(0, 60);
    return [thread];
  });
}

// ---- What the assistants remember --------------------------------------------------------

export const CODEX_MEMORY: MemorySource = { label: "Codex", key: "codex", hint: "Перенесено из памяти Codex (~/.codex/memories)" };
export const CLAUDE_CODE_MEMORY: MemorySource = {
  label: "Claude Code",
  key: "claude-code",
  hint: "Перенесено из памяти Claude Code (папки memory у проектов)"
};

async function readIf(file: string): Promise<string> {
  return fs.readFile(file, "utf8").catch(() => "");
}

export async function codexMemoryText(paths: SessionPaths): Promise<string> {
  const root = path.join(paths.codexHome, "memories");
  const parts = [await readIf(path.join(root, "memory_summary.md")), await readIf(path.join(root, "MEMORY.md"))];
  return parts.filter((part) => part.trim()).join("\n\n");
}

export async function claudeMemoryText(paths: SessionPaths): Promise<string> {
  const dirs = await fs.readdir(paths.claudeProjects).catch(() => [] as string[]);
  const parts: string[] = [];
  for (const dir of dirs.sort()) {
    if (SKIP_CLAUDE_DIR.test(dir)) continue;
    const folder = path.join(paths.claudeProjects, dir, "memory");
    const files = (await fs.readdir(folder).catch(() => [] as string[])).filter((name) => name.endsWith(".md")).sort();
    const texts: string[] = [];
    for (const name of files) {
      const text = (await readIf(path.join(folder, name))).trim();
      if (text) texts.push(name === "MEMORY.md" ? text : `### ${name}\n${text}`);
    }
    if (texts.length) parts.push(`## Проект ${dir.replace(/^-Users-[^-]+-/, "").replace(/-/g, " ")}\n${texts.join("\n\n")}`);
  }
  return parts.join("\n\n");
}

// ---- The import --------------------------------------------------------------------------

export interface SessionsResult {
  claude?: ImportResult;
  codex?: ImportResult;
  memories: Array<{ label: string; facts: number; rel: string }>;
  errors: string[];
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

/**
 * Imports both histories. `first` reads every session with the model (one-time migration);
 * later runs read only sessions changed in the last weeks. Memory files are re-read when they change.
 */
export async function importAiSessions(
  deps: ImportDeps,
  options: { paths?: SessionPaths; first?: boolean } = {}
): Promise<SessionsResult> {
  const paths = options.paths ?? defaultSessionPaths();
  const window = options.first ? { recentDays: 3_650, maxSummarized: 200 } : {};
  const result: SessionsResult = { memories: [], errors: [] };

  try {
    result.claude = await importThreads(CLAUDE_CODE, await readClaudeSessions(paths), deps, window);
  } catch (error) {
    result.errors.push(`Claude Code: ${error instanceof Error ? error.message : String(error)}`);
  }
  try {
    result.codex = await importThreads(CODEX, await readCodexThreads(paths), deps, window);
  } catch (error) {
    result.errors.push(`Codex: ${error instanceof Error ? error.message : String(error)}`);
  }

  const hashesFile = path.join(deps.stateRoot, "ai-memory-hashes.json");
  const hashes = JSON.parse(await readIf(hashesFile) || "{}") as Record<string, string>;
  for (const [source, read] of [
    [CODEX_MEMORY, codexMemoryText],
    [CLAUDE_CODE_MEMORY, claudeMemoryText]
  ] as const) {
    const text = await read(paths);
    if (!text.trim() || hashes[source.key] === hash(text)) continue;
    try {
      const saved = await importChatgptMemory(text, deps, source);
      result.memories.push({ label: source.label, facts: saved.facts, rel: saved.rel });
      hashes[source.key] = hash(text);
    } catch (error) {
      result.errors.push(`Память ${source.label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  await fs.mkdir(deps.stateRoot, { recursive: true });
  await fs.writeFile(hashesFile, JSON.stringify(hashes, null, 2), "utf8");
  return result;
}

export function sessionsSummary(result: SessionsResult): string {
  const lines: string[] = [];
  if (result.claude) lines.push(importSummary(result.claude));
  if (result.codex) lines.push(importSummary(result.codex));
  for (const memory of result.memories) {
    lines.push(`Память ${memory.label}: ${memory.facts} фактов → [[${memory.rel.replace(/\.md$/, "")}]].`);
  }
  if (result.errors.length) lines.push(`Не получилось: ${result.errors.join("; ")}`);
  return lines.join("\n") || "Новых сессий Claude Code и Codex нет.";
}
