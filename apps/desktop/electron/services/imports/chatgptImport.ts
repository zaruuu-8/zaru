import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { safeMemoryFilename } from "@zaru/memory";
import type { EngineHub } from "../engines/hub.js";
import { appendToDayFile, KINDS, redactSecrets, type AutoItem, type AutoKind } from "../jarvis/autoMemory.js";
import { dayKey } from "../jarvis/jarvisVault.js";
import type { ProjectArchive } from "../projects/projectArchive.js";

/**
 * ChatGPT's own data export (Settings → Data controls → Export) into the Vault:
 * - every chat becomes a note in Zaru AI/ChatGPT/<year>/ (no model, searchable right away);
 * - recent new or changed chats are read by a model in batches: a one-line summary, the key
 *   facts and decisions, linked to project cards;
 * - a map of all chats by month. Importing again only touches what changed.
 */

export const CHATGPT_FOLDER = "ChatGPT";
/** Only chats touched in the last weeks go through the model; older ones are kept as text. */
const RECENT_DAYS = 21;
const MAX_SUMMARIZED = 40;
const BATCH_CHARS = 22_000;
const MAX_NOTE_MESSAGE = 30_000;

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  at?: number;
}

export interface ChatThread {
  id: string;
  title: string;
  created: number;
  updated: number;
  /** "g-p-…" for chats in a ChatGPT Project, "g-…" for a custom GPT. */
  gizmoId?: string;
  /** Working folder of a coding session (Claude Code, Codex). */
  cwd?: string;
  messages: ChatMessage[];
}

/** Where chats come from; each source has its own folder, map and index in the Vault. */
export interface ChatSource {
  key: "chatgpt" | "claude" | "claude-code" | "codex";
  /** Folder under Zaru AI. */
  folder: string;
  /** Name of the assistant in notes: «ChatGPT», «Claude», «Codex». */
  assistant: string;
  /** «Чат ChatGPT», «Сессия Claude Code» */
  noun: string;
  mapName: string;
  mapTitle: string;
  url?: (thread: ChatThread) => string | undefined;
}

export const CHATGPT: ChatSource = {
  key: "chatgpt",
  folder: "ChatGPT",
  assistant: "ChatGPT",
  noun: "Чат ChatGPT",
  mapName: "_Чаты ChatGPT.md",
  mapTitle: "Чаты ChatGPT",
  url: (thread) => `https://chatgpt.com/c/${thread.id}`
};

export const CLAUDE_AI: ChatSource = {
  key: "claude",
  folder: "Claude",
  assistant: "Claude",
  noun: "Чат Claude",
  mapName: "_Чаты Claude.md",
  mapTitle: "Чаты Claude",
  url: (thread) => `https://claude.ai/chat/${thread.id}`
};

export const CLAUDE_CODE: ChatSource = {
  key: "claude-code",
  folder: "Claude Code",
  assistant: "Claude",
  noun: "Сессия Claude Code",
  mapName: "_Сессии Claude Code.md",
  mapTitle: "Сессии Claude Code"
};

export const CODEX: ChatSource = {
  key: "codex",
  folder: "Codex",
  assistant: "Codex",
  noun: "Тред Codex",
  mapName: "_Треды Codex.md",
  mapTitle: "Треды Codex"
};

// ---- Reading the zip ---------------------------------------------------------------------

function run(command: string, args: string[], maxBuffer = 1_500_000_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(command, args, { maxBuffer, timeout: 5 * 60_000 }, (error, stdout) => (error ? reject(error) : resolve(stdout)))
  );
}

export async function zipEntries(zip: string): Promise<string[]> {
  return (await run("unzip", ["-Z1", zip], 20_000_000)).split("\n").map((line) => line.trim()).filter(Boolean);
}

const CONVERSATIONS_RE = /(^|\/)conversations(-\d+)?\.json$/;

export async function isChatgptExport(zip: string): Promise<boolean> {
  const entries = await zipEntries(zip).catch(() => []);
  return entries.some((entry) => CONVERSATIONS_RE.test(entry));
}

/** A ChatGPT or a claude.ai data export: both keep chats in conversations.json. */
export async function readExport(zip: string): Promise<{ source: ChatSource; threads: ChatThread[] }> {
  const entries = (await zipEntries(zip)).filter((entry) => CONVERSATIONS_RE.test(entry));
  if (!entries.length) throw new Error("В архиве нет conversations.json: это не выгрузка ChatGPT или Claude.");
  const threads: ChatThread[] = [];
  let source = CHATGPT;
  for (const entry of entries) {
    const json = await run("unzip", ["-p", zip, entry]);
    if (isClaudeExport(json)) {
      source = CLAUDE_AI;
      threads.push(...parseClaudeConversations(json));
    } else {
      threads.push(...parseConversations(json));
    }
  }
  return { source, threads };
}

function isClaudeExport(json: string): boolean {
  const head = json.slice(0, 20_000);
  return /"chat_messages"\s*:/.test(head) || (/"uuid"\s*:/.test(head) && !/"mapping"\s*:/.test(head));
}

interface RawClaudeMessage {
  sender?: string;
  text?: string;
  content?: Array<{ type?: string; text?: string }>;
  created_at?: string;
}

/** claude.ai export (Settings → Privacy → Export data): conversations with chat_messages. */
export function parseClaudeConversations(json: string): ChatThread[] {
  const raw = JSON.parse(json) as Array<{
    uuid?: string;
    name?: string;
    created_at?: string;
    updated_at?: string;
    chat_messages?: RawClaudeMessage[];
  }>;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((conversation): ChatThread[] => {
    if (!conversation.uuid) return [];
    const messages: ChatMessage[] = [];
    for (const message of conversation.chat_messages ?? []) {
      const role = message.sender === "human" ? "user" : message.sender === "assistant" ? "assistant" : undefined;
      if (!role) continue;
      const fromParts = (message.content ?? []).filter((part) => part.type === "text" && part.text).map((part) => part.text!).join("\n");
      const text = (fromParts || message.text || "").trim();
      if (!text) continue;
      const at = message.created_at ? Date.parse(message.created_at) : NaN;
      messages.push({ role, text, ...(Number.isFinite(at) ? { at } : {}) });
    }
    if (!messages.length) return [];
    const created = Date.parse(conversation.created_at ?? "") || messages[0]!.at || 0;
    return [
      {
        id: conversation.uuid,
        title: (conversation.name ?? "").trim() || messages[0]!.text.slice(0, 60),
        created,
        updated: Date.parse(conversation.updated_at ?? "") || created,
        messages
      }
    ];
  });
}

// ---- Parsing the export ------------------------------------------------------------------

interface RawNode {
  parent?: string | null;
  message?: {
    author?: { role?: string };
    content?: { content_type?: string; parts?: unknown[]; text?: string };
    create_time?: number | null;
    recipient?: string;
    metadata?: Record<string, unknown>;
  } | null;
}

interface RawConversation {
  id?: string;
  conversation_id?: string;
  title?: string | null;
  create_time?: number | null;
  update_time?: number | null;
  current_node?: string;
  gizmo_id?: string | null;
  /** Newer exports name the Project / GPT here instead of gizmo_id. */
  conversation_template_id?: string | null;
  mapping?: Record<string, RawNode>;
}

function partText(part: unknown): string {
  if (typeof part === "string") return part;
  if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
    return (part as { text: string }).text;
  }
  return "";
}

/** The visible thread (current branch) of each chat: user and assistant text only. */
export function parseConversations(json: string): ChatThread[] {
  const raw = JSON.parse(json) as RawConversation[];
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((conversation): ChatThread[] => {
    const id = conversation.conversation_id ?? conversation.id;
    const mapping = conversation.mapping ?? {};
    if (!id) return [];
    const chain: RawNode[] = [];
    const seen = new Set<string>();
    let node = conversation.current_node;
    while (node && mapping[node] && !seen.has(node)) {
      seen.add(node);
      chain.push(mapping[node]!);
      node = mapping[node]!.parent ?? undefined;
    }
    chain.reverse();
    const messages: ChatMessage[] = [];
    for (const { message } of chain) {
      const role = message?.author?.role;
      if (role !== "user" && role !== "assistant") continue;
      if (message?.metadata?.is_visually_hidden_from_conversation) continue;
      if (role === "assistant" && message?.recipient && message.recipient !== "all") continue;
      const type = message?.content?.content_type;
      if (type !== "text" && type !== "multimodal_text") continue;
      const text = (message?.content?.parts ?? []).map(partText).join("\n").trim();
      if (!text) continue;
      messages.push({ role, text, ...(message?.create_time ? { at: message.create_time * 1000 } : {}) });
    }
    if (!messages.length) return [];
    const created = (conversation.create_time ?? 0) * 1000 || messages[0]!.at || 0;
    return [
      {
        id,
        title: (conversation.title ?? "").trim() || messages[0]!.text.slice(0, 60),
        created,
        updated: (conversation.update_time ?? 0) * 1000 || created,
        ...((conversation.gizmo_id ?? conversation.conversation_template_id)
          ? { gizmoId: (conversation.gizmo_id ?? conversation.conversation_template_id)! }
          : {}),
        messages
      }
    ];
  });
}

// ---- Index of what is already in the Vault -----------------------------------------------

interface IndexEntry {
  file: string;
  title: string;
  created: number;
  updated: number;
  summary?: string;
  project?: string;
}

interface ImportIndex {
  zips: string[];
  chats: Record<string, IndexEntry>;
}

async function readIndex(file: string): Promise<ImportIndex> {
  return fs
    .readFile(file, "utf8")
    .then((raw) => JSON.parse(raw) as ImportIndex)
    .catch(() => ({ zips: [], chats: {} }));
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(`${file}.tmp`, text, "utf8");
  await fs.rename(`${file}.tmp`, file);
}

function yamlString(value: string): string {
  return JSON.stringify(value);
}

/** Whole notes stay readable in Obsidian: very long coding sessions are cut. */
const MAX_NOTE_BODY = 400_000;

function noteText(
  thread: ChatThread,
  entry: Pick<IndexEntry, "summary" | "project">,
  highlights: string[],
  source: ChatSource = CHATGPT
): string {
  const created = dayKey(new Date(thread.created));
  const url = source.url?.(thread);
  const front = [
    "---",
    `type: ${source.key === "chatgpt" ? "chatgpt-chat" : `${source.key}-chat`}`,
    `source: ${source.key}`,
    `${source.key === "chatgpt" ? "chatgpt_id" : "chat_id"}: ${yamlString(thread.id)}`,
    `title: ${yamlString(thread.title)}`,
    `created: ${created}`,
    `updated: ${dayKey(new Date(thread.updated))}`,
    ...(url ? [`url: ${url}`] : []),
    ...(thread.cwd ? [`folder: ${yamlString(thread.cwd)}`] : []),
    ...(thread.gizmoId?.startsWith("g-p-") ? [`chatgpt_project: ${yamlString(thread.gizmoId)}`] : []),
    ...(entry.project ? [`project: ${yamlString(`[[${entry.project}]]`)}`] : []),
    ...(entry.summary ? [`summary: ${yamlString(entry.summary)}`] : []),
    `tags: [${source.key}]`,
    "---",
    ""
  ].join("\n");
  const where = url ? ` [Открыть в ${source.assistant}](${url})` : thread.cwd ? ` Папка: \`${thread.cwd}\`` : "";
  const head = [`# ${thread.title}`, "", `> ${source.noun} от ${created}.${where}`];
  if (entry.summary) head.push("", entry.summary);
  if (highlights.length) head.push("", "## Главное", "", ...highlights.map((line) => `- ${line}`));
  let body = thread.messages
    .map((message) => `## ${message.role === "user" ? "Я" : source.assistant}\n\n${redactSecrets(message.text).slice(0, MAX_NOTE_MESSAGE)}`)
    .join("\n\n");
  if (body.length > MAX_NOTE_BODY) body = `${body.slice(0, MAX_NOTE_BODY)}\n\n…_(дальше обрезано: сессия слишком длинная)_`;
  return `${front}${head.join("\n")}\n\n---\n\n${body}\n`;
}

function notePath(thread: ChatThread, taken: Set<string>, source: ChatSource = CHATGPT): string {
  const created = new Date(thread.created || thread.updated);
  // Cut by whole characters: slicing UTF-16 can leave half an emoji, which macOS refuses in a filename.
  const title = Array.from(safeMemoryFilename(thread.title).replace(/\.md$/, "").replace(/\p{Co}|\p{Cs}|\p{Cc}|\p{Cn}/gu, ""))
    .slice(0, 70)
    .join("")
    .trim();
  const base = `${dayKey(created)} ${title || "Чат"}`;
  let rel = path.posix.join(source.folder, String(created.getFullYear()), `${base}.md`);
  if (taken.has(rel)) rel = path.posix.join(source.folder, String(created.getFullYear()), `${base} ${thread.id.slice(0, 6)}.md`);
  return rel;
}

// ---- Reading chats with a model ----------------------------------------------------------

interface Digest {
  summary: string;
  project?: string;
  items: AutoItem[];
}

/** What a model sees of a chat: the user's messages and the end of the assistant's last answer. */
export function chatExcerpt(thread: ChatThread, source: ChatSource = CHATGPT, project?: string): string {
  const user = thread.messages
    .filter((message) => message.role === "user")
    .map((message) => `— ${redactSecrets(message.text).replace(/\s+/g, " ").slice(0, 600)}`)
    .join("\n")
    .slice(0, 3_500);
  const last = [...thread.messages].reverse().find((message) => message.role === "assistant");
  const answer = last ? redactSecrets(last.text).replace(/\s+/g, " ").slice(0, 1_200) : "";
  const where = thread.cwd ? `\nПапка: ${thread.cwd}${project ? ` (проект «${project}»)` : ""}` : "";
  return `${source.noun}: «${thread.title}» (${dayKey(new Date(thread.updated))})${where}\nПользователь писал:\n${user}${answer ? `\nПоследний ответ ${source.assistant} (начало):\n${answer}` : ""}`;
}

const DIGEST_PROMPT = (projects: string[], assistant = "ChatGPT") => `Ты ведёшь Second Brain пользователя. Ниже его чаты с ${assistant} (пронумерованы).
Для каждого чата: summary — одна строка, о чём чат и чем закончился; project — название проекта из списка,
если чат про него (папка проекта — сильная подсказка), иначе null; items — до 5 пунктов, которые стоит помнить (факты о пользователе, решения,
планы с датами, люди, идеи, итоговые выводы). Пиши коротко и самодостаточно, от третьего лица.
Не бери общие знания, которые ассистент просто объяснял, и технические детали кода, — только то, что относится к жизни, работе, учёбе
и проектам пользователя. Пароли, коды и номера — никогда. sensitive=true для здоровья, денег, отношений.
Проекты: ${projects.length ? projects.join("; ") : "нет"}
Ответь ТОЛЬКО JSON: {"chats":[{"i":1,"summary":"...","project":null,"items":[{"text":"...","kind":"fact|decision|plan|person|idea","sensitive":false}]}]}`;

export function parseDigests(text: string, count: number): Map<number, Digest> {
  const match = text.match(/\{[\s\S]*\}/)?.[0];
  if (!match) throw new Error("Модель не вернула JSON.");
  const value = JSON.parse(match) as { chats?: unknown };
  const out = new Map<number, Digest>();
  for (const raw of Array.isArray(value.chats) ? value.chats : []) {
    const chat = raw as Record<string, unknown>;
    const i = Number(chat.i);
    if (!Number.isInteger(i) || i < 1 || i > count) continue;
    const items = (Array.isArray(chat.items) ? chat.items : []).flatMap((rawItem): AutoItem[] => {
      const item = rawItem as Record<string, unknown>;
      const body = typeof item.text === "string" ? redactSecrets(item.text.trim()).slice(0, 400) : "";
      if (!body) return [];
      const kind = KINDS.has(item.kind as AutoKind) ? (item.kind as AutoKind) : "fact";
      return [{ text: body, kind, sensitive: item.sensitive === true }];
    });
    const project = typeof chat.project === "string" && chat.project.trim() ? chat.project.trim() : undefined;
    out.set(i, {
      summary: typeof chat.summary === "string" ? chat.summary.trim().slice(0, 200) : "",
      ...(project ? { project } : {}),
      items: items.slice(0, 5)
    });
  }
  return out;
}

// ---- The import --------------------------------------------------------------------------

export interface ImportDeps {
  hub: EngineHub;
  archive: ProjectArchive;
  /** Zaru AI folder in the Vault. */
  managedRoot: string;
  /** <userData>/imports: the index of imported chats. */
  stateRoot: string;
  scratch: string;
  now?: () => Date;
}

export interface ImportResult {
  total: number;
  added: number;
  updated: number;
  summarized: number;
  projectLines: number;
  alreadyImported: boolean;
  source: ChatSource;
}

export interface ImportOptions {
  /** Only chats touched within this many days go through the model. */
  recentDays?: number;
  maxSummarized?: number;
  /** Remembered so the same zip is not imported twice. */
  zipKey?: string;
}

function indexPath(stateRoot: string, source: ChatSource): string {
  return path.join(stateRoot, source.key === "chatgpt" ? "chatgpt-index.json" : `${source.key}-index.json`);
}

export async function importChatgptExport(zip: string, deps: ImportDeps): Promise<ImportResult> {
  const stat = await fs.stat(zip);
  const { source, threads } = await readExport(zip);
  return importThreads(source, threads, deps, { zipKey: `${path.basename(zip)}:${stat.size}` });
}

/** Card whose connected folder contains a session's working folder. */
async function cardForFolder(archive: ProjectArchive, cwd: string | undefined) {
  if (!cwd) return undefined;
  const home = process.env.HOME ?? "";
  const norm = (folder: string) => folder.replace(/^~(?=\/|$)/, home).replace(/\/+$/, "");
  const target = norm(cwd);
  let best: { card: Awaited<ReturnType<ProjectArchive["list"]>>[number]; length: number } | undefined;
  for (const card of await archive.list()) {
    for (const folder of card.folders ?? []) {
      const root = norm(folder);
      if ((target === root || target.startsWith(`${root}/`)) && root.length > (best?.length ?? 0)) best = { card, length: root.length };
    }
  }
  return best?.card;
}

/** Writes chats of one source into the Vault; recent changed ones are read by a model. */
export async function importThreads(
  source: ChatSource,
  threads: ChatThread[],
  deps: ImportDeps,
  options: ImportOptions = {}
): Promise<ImportResult> {
  const now = deps.now?.() ?? new Date();
  const recentDays = options.recentDays ?? RECENT_DAYS;
  const maxSummarized = options.maxSummarized ?? MAX_SUMMARIZED;
  const indexFile = indexPath(deps.stateRoot, source);
  const index = await readIndex(indexFile);
  const taken = new Set(Object.values(index.chats).map((entry) => entry.file));
  const changed: ChatThread[] = [];
  let added = 0;
  let updated = 0;

  for (const thread of threads) {
    const known = index.chats[thread.id];
    if (known && known.updated >= thread.updated) continue;
    const file = known?.file ?? notePath(thread, taken, source);
    taken.add(file);
    // Keep an earlier summary until the model reads the chat again.
    const entry: IndexEntry = { file, title: thread.title, created: thread.created, updated: thread.updated };
    if (known?.summary) entry.summary = known.summary;
    if (known?.project) entry.project = known.project;
    index.chats[thread.id] = entry;
    await writeAtomic(path.join(deps.managedRoot, file), noteText(thread, entry, [], source));
    if (known) updated += 1;
    else added += 1;
    changed.push(thread);
  }

  // The model reads only recent changed chats, newest first, a few per call.
  const recent = changed
    .filter((thread) => now.getTime() - thread.updated < recentDays * 24 * 60 * 60_000)
    .sort((a, b) => b.updated - a.updated)
    .slice(0, maxSummarized);
  const cards = (await deps.archive.list()).filter((card) => !card.archived);
  const projectNames = cards.map((card) => [card.name, ...card.aliases].join(" / "));
  let summarized = 0;
  let projectLines = 0;
  const loose: AutoItem[] = [];
  const batches: ChatThread[][] = [];
  let current: ChatThread[] = [];
  let size = 0;
  const folderCards = new Map<string, string>();
  for (const thread of recent) {
    const card = await cardForFolder(deps.archive, thread.cwd);
    if (card) folderCards.set(thread.id, card.name);
  }
  const excerpt = (thread: ChatThread) => chatExcerpt(thread, source, folderCards.get(thread.id));
  for (const thread of recent) {
    const length = excerpt(thread).length;
    if (current.length && size + length > BATCH_CHARS) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(thread);
    size += length;
  }
  if (current.length) batches.push(current);

  await fs.mkdir(deps.scratch, { recursive: true });
  for (const batch of batches) {
    const prompt = `${DIGEST_PROMPT(projectNames, source.assistant)}\n\n${batch.map((thread, i) => `### ${i + 1}\n${excerpt(thread)}`).join("\n\n")}`;
    const result = await deps.hub.run(
      { kind: "chat", complexity: 2, reason: `${source.key} import` },
      { prompt, cwd: deps.scratch, access: "none", timeoutMs: 6 * 60_000, maxTurns: 1 }
    );
    if (!result.ok) break; // The notes are saved either way; these chats just stay without a summary.
    let digests: Map<number, Digest>;
    try {
      digests = parseDigests(result.text, batch.length);
    } catch {
      continue;
    }
    for (const [i, digest] of digests) {
      const thread = batch[i - 1]!;
      const entry = index.chats[thread.id]!;
      const named = digest.project ?? folderCards.get(thread.id);
      const card = named ? await deps.archive.find(named) : undefined;
      if (digest.summary) entry.summary = digest.summary;
      if (card) entry.project = card.name;
      const link = `[[${entry.file.replace(/\.md$/, "")}|${thread.title}]]`;
      const keep = digest.items.filter((item) => !item.sensitive);
      await writeAtomic(
        path.join(deps.managedRoot, entry.file),
        noteText(thread, entry, digest.items.map((item) => item.text), source)
      );
      summarized += 1;
      if (card) {
        for (const item of keep) {
          await deps.archive.addLine(card.slug, item.kind === "decision" ? "Решения" : "Заметки", `${item.text} (${link})`, new Date(thread.updated));
          projectLines += 1;
        }
        if (!keep.length && digest.summary) {
          await deps.archive.addLine(card.slug, "Заметки", `${source.noun.toLowerCase()}: ${digest.summary} (${link})`, new Date(thread.updated));
          projectLines += 1;
        }
      } else {
        loose.push(...keep.map((item) => ({ ...item, text: `${item.text} (${link})` })));
      }
    }
  }
  await appendToDayFile(deps.managedRoot, dayKey(now), loose);

  if (options.zipKey && !index.zips.includes(options.zipKey)) index.zips.push(options.zipKey);
  await writeAtomic(indexFile, JSON.stringify(index, null, 2));
  await writeMap(deps.managedRoot, index, source);
  return { total: threads.length, added, updated, summarized, projectLines, alreadyImported: false, source };
}

/** Was this exact zip imported before (same name and size)? */
export async function alreadyImported(zip: string, stateRoot: string): Promise<boolean> {
  const stat = await fs.stat(zip).catch(() => undefined);
  if (!stat) return false;
  const key = `${path.basename(zip)}:${stat.size}`;
  for (const source of [CHATGPT, CLAUDE_AI]) {
    if ((await readIndex(indexPath(stateRoot, source))).zips.includes(key)) return true;
  }
  return false;
}

async function writeMap(managedRoot: string, index: ImportIndex, source: ChatSource): Promise<void> {
  const months = new Map<string, IndexEntry[]>();
  for (const entry of Object.values(index.chats)) {
    const month = dayKey(new Date(entry.updated || entry.created)).slice(0, 7);
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  const sections = [...months.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, entries]) => {
      const lines = entries
        .sort((a, b) => b.updated - a.updated)
        .map(
          (entry) =>
            `- [[${entry.file.replace(/\.md$/, "")}|${entry.title}]]${entry.summary ? ` — ${entry.summary}` : ""}${entry.project ? ` · [[${entry.project}]]` : ""}`
        );
      return `## ${month}\n\n${lines.join("\n")}`;
    });
  const text = `---
type: ${source.key}-map
source: zaru
---

# ${source.mapTitle}

> Все ${source.mapTitle.toLowerCase()}, новые сверху. Каждый — отдельная заметка; у прочитанных есть краткое содержание.

${sections.join("\n\n")}
`;
  await writeAtomic(path.join(managedRoot, source.folder, source.mapName), text);
}

export function importSummary(result: ImportResult, source: ChatSource = result.source): string {
  if (!result.added && !result.updated) return `${source.mapTitle}: всего ${result.total}, новых нет.`;
  return [
    `${source.mapTitle}: ${result.added} новых, ${result.updated} обновлённых (всего ${result.total}).`,
    `Все лежат в Zaru AI/${source.folder}, карта — «${source.mapName.replace(/\.md$/, "")}».`,
    result.summarized ? `Свежие (${result.summarized}) прочитал: краткое содержание, главное${result.projectLines ? `, ${result.projectLines} записей в карточки проектов` : ""}.` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

/** Newest ChatGPT export in a folder (Downloads), modified within `days`. */
export async function findExport(folder: string, days = 14): Promise<string | undefined> {
  const names = await fs.readdir(folder).catch(() => [] as string[]);
  const candidates: Array<{ file: string; mtime: number }> = [];
  for (const name of names) {
    if (!name.toLowerCase().endsWith(".zip")) continue;
    const file = path.join(folder, name);
    const stat = await fs.stat(file).catch(() => undefined);
    if (!stat || Date.now() - stat.mtimeMs > days * 24 * 60 * 60_000) continue;
    candidates.push({ file, mtime: stat.mtimeMs });
  }
  candidates.sort((a, b) => b.mtime - a.mtime);
  for (const candidate of candidates.slice(0, 10)) {
    if (await isChatgptExport(candidate.file)) return candidate.file;
  }
  return undefined;
}
