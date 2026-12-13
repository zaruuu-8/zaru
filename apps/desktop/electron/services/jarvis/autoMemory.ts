import fs from "node:fs/promises";
import path from "node:path";
import type { Conversation } from "@zaru/shared";
import type { EngineHub } from "../engines/hub.js";
import type { ProjectArchive } from "../projects/projectArchive.js";
import { parseProjectCommand } from "../projects/projectCommands.js";
import { dayKey } from "./jarvisVault.js";

/**
 * Auto-memory: once a day Zaru reads what the user wrote (chat and Telegram, never its own replies),
 * picks what is worth keeping and files it: project facts into the project card, the rest into
 * Zaru AI/Автопамять/<day>.md. Personal things (health, money, relationships) are not written on
 * their own: they wait in <userData>/night for a "сохрани из автопамяти N".
 */

export const AUTO_FOLDER = "Автопамять";
/** Days looked back when catching up (the app may have been closed for a while). */
const CATCH_UP_DAYS = 3;
const MAX_MESSAGE = 1_500;
const MAX_INPUT = 24_000;
const MAX_ITEMS = 15;

export type AutoKind = "fact" | "decision" | "plan" | "person" | "idea";
const KIND_LABEL: Record<AutoKind, string> = {
  fact: "Факты",
  decision: "Решения",
  plan: "Планы и договорённости",
  person: "Люди",
  idea: "Идеи"
};

export interface AutoItem {
  text: string;
  kind: AutoKind;
  project?: string;
  sensitive: boolean;
}

export interface AutoReport {
  day: string;
  /** Numbered for "забудь из автопамяти N" / "сохрани из автопамяти N". */
  saved: Array<{ n: number; text: string; where: string }>;
  pending: Array<{ n: number; text: string; kind: AutoKind; project?: string }>;
}

// ---- Input -------------------------------------------------------------------------------

const EXPLICIT_MEMORY_RE = /remember this|запомни|сохрани.*(памят|brain|obsidian)/i;

/** Secrets never leave the Mac, even to the model: they are replaced before anything is sent. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b\d{6,12}:[A-Za-z0-9_-]{30,}\b/g, "[скрыто]")
    .replace(/\b(?:sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}\b/g, "[скрыто]")
    .replace(/\b(?:\d[ -]?){13,19}\b/g, "[скрыто]")
    // "пароль от wifi qwerty", "пароль: x", "token=…", "пин-код 1234"
    .replace(/(парол[ьяюе]\S*(?:\s+(?:от|для)\s+\S+)?\s*[:=—-]?\s*)\S+/giu, "$1[скрыто]")
    .replace(/((?<!\p{L})(?:password|passwd|пин-?код|pin|token|токен|api[ _-]?key|secret|секрет)(?=[\s:=—-])\s*[:=—-]?\s*)\S+/giu, "$1[скрыто]")
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}\b/g, "[скрыто]");
}

/** What the user wrote that day, oldest first, with time and where (app or Telegram). */
export function dayMessages(conversations: Conversation[], day: string): string[] {
  const lines: Array<{ at: number; line: string }> = [];
  for (const conversation of conversations) {
    const channel = /telegram/i.test(conversation.title) ? "Telegram" : "чат";
    for (const message of conversation.messages ?? []) {
      if (message.role !== "user") continue;
      const at = new Date(message.createdAt);
      if (dayKey(at) !== day) continue;
      const text = message.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      // Already handled: explicit "запомни" and project commands went to the Vault when said.
      if (text.length < 12 || EXPLICIT_MEMORY_RE.test(text) || parseProjectCommand(text)) continue;
      const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
      lines.push({ at: at.getTime(), line: `[${time}, ${channel}] ${redactSecrets(text).slice(0, MAX_MESSAGE)}` });
    }
  }
  lines.sort((a, b) => a.at - b.at);
  const out: string[] = [];
  let total = 0;
  for (const { line } of lines) {
    if (total + line.length > MAX_INPUT) break;
    out.push(line);
    total += line.length;
  }
  return out;
}

export function autoMemoryPrompt(day: string, messages: string[], projects: string[]): string {
  return `Ты ведёшь Second Brain пользователя. Ниже его сообщения ассистенту за ${day} (только его слова).
Выбери то, что стоит помнить через неделю и через год: факты о нём и его жизни, решения, планы и
договорённости (с датами), люди (кто это, о чём договорились), идеи, цифры. Пиши от третьего лица
коротко и самодостаточно, чтобы было понятно без переписки («Решил перенести запуск бота на январь»).
НЕ бери: болтовню, вопросы к ассистенту без фактов о пользователе, команды и просьбы что-то сделать,
напоминания, то, что очевидно временно. Пароли, коды и номера не записывай никогда.
Если ничего стоящего нет — верни пустой список. Не больше ${MAX_ITEMS} пунктов.
sensitive=true для здоровья, денег и долгов, отношений и семьи, интимного, юридических проблем.
project — название проекта из списка, если пункт про него, иначе null.
Проекты: ${projects.length ? projects.join("; ") : "нет"}
Ответь ТОЛЬКО JSON: {"items":[{"text":"...","kind":"fact|decision|plan|person|idea","project":null,"sensitive":false}]}

Сообщения:
${messages.join("\n")}`;
}

export const KINDS = new Set<AutoKind>(["fact", "decision", "plan", "person", "idea"]);

export function parseAutoItems(text: string): AutoItem[] {
  const match = text.match(/\{[\s\S]*\}/)?.[0];
  if (!match) throw new Error("Модель не вернула JSON.");
  const value = JSON.parse(match) as { items?: unknown };
  if (!Array.isArray(value.items)) return [];
  return value.items
    .flatMap((raw): AutoItem[] => {
      if (!raw || typeof raw !== "object") return [];
      const item = raw as Record<string, unknown>;
      const body = typeof item.text === "string" ? redactSecrets(item.text.trim()).slice(0, 400) : "";
      if (!body) return [];
      const kind = KINDS.has(item.kind as AutoKind) ? (item.kind as AutoKind) : "fact";
      const project = typeof item.project === "string" && item.project.trim() ? item.project.trim() : undefined;
      return [{ text: body, kind, ...(project ? { project } : {}), sensitive: item.sensitive === true }];
    })
    .slice(0, MAX_ITEMS);
}

// ---- Output ------------------------------------------------------------------------------

function dayFile(managedRoot: string, day: string): string {
  return path.join(managedRoot, AUTO_FOLDER, `${day}.md`);
}

export async function appendToDayFile(managedRoot: string, day: string, items: AutoItem[]): Promise<void> {
  if (!items.length) return;
  const file = dayFile(managedRoot, day);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const existing = await fs.readFile(file, "utf8").catch(() => "");
  const sections = new Map<string, string[]>();
  for (const match of existing.matchAll(/^## (.+)\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
    sections.set(match[1]!.trim(), match[2]!.split("\n").filter((line) => line.startsWith("- ")));
  }
  for (const item of items) {
    const heading = KIND_LABEL[item.kind];
    const list = sections.get(heading) ?? [];
    const line = `- ${item.text}${item.project ? ` ([[${item.project}]])` : ""}`;
    if (!list.includes(line)) list.push(line);
    sections.set(heading, list);
  }
  const order = Object.values(KIND_LABEL);
  const body = [...sections.entries()]
    .sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]))
    .map(([heading, lines]) => `## ${heading}\n\n${lines.join("\n")}\n`)
    .join("\n");
  const text = `---
type: auto-memory
date: ${day}
source: zaru-auto
tags: [автопамять]
---

# Автопамять ${day}

> Записано автоматически из переписки с Zaru. Лишнее — удали строку или скажи «забудь из автопамяти N».

${body}`;
  const temp = `${file}.tmp`;
  await fs.writeFile(temp, text, "utf8");
  await fs.rename(temp, file);
}

function markerFile(workRoot: string, day: string): string {
  return path.join(workRoot, `automemory-${day}.done`);
}

export function reportFile(workRoot: string): string {
  return path.join(workRoot, "automemory-last.json");
}

export async function readReport(workRoot: string): Promise<AutoReport | undefined> {
  return fs
    .readFile(reportFile(workRoot), "utf8")
    .then((raw) => JSON.parse(raw) as AutoReport)
    .catch(() => undefined);
}

async function writeReport(workRoot: string, report: AutoReport): Promise<void> {
  await fs.mkdir(workRoot, { recursive: true });
  await fs.writeFile(reportFile(workRoot), JSON.stringify(report, null, 2), "utf8");
}

export interface AutoMemoryDeps {
  conversations: () => Promise<Conversation[]>;
  hub: EngineHub;
  archive: ProjectArchive;
  /** Zaru AI folder in the Vault. */
  managedRoot: string;
  /** <userData>/night: markers and the last report. */
  workRoot: string;
  /** Scratch folder for the model run. */
  scratch: string;
  now?: () => Date;
}

/** Remembers one finished day. Returns undefined when the day was already done (or is running). */
export async function rememberDay(day: string, deps: AutoMemoryDeps): Promise<AutoReport | undefined> {
  await fs.mkdir(deps.workRoot, { recursive: true });
  // The marker is taken first so the app and the night runner never do the same day twice.
  const marker = markerFile(deps.workRoot, day);
  const taken = await fs.writeFile(marker, new Date().toISOString(), { flag: "wx" }).then(
    () => true,
    () => false
  );
  if (!taken) return undefined;
  try {
    const messages = dayMessages(await deps.conversations(), day);
    const report: AutoReport = { day, saved: [], pending: [] };
    if (!messages.length) return report;
    const cards = await deps.archive.list();
    const projects = cards.filter((card) => !card.archived).map((card) => [card.name, ...card.aliases].join(" / "));
    await fs.mkdir(deps.scratch, { recursive: true });
    const result = await deps.hub.run(
      { kind: "chat", complexity: 2, reason: "auto-memory" },
      { prompt: autoMemoryPrompt(day, messages, projects), cwd: deps.scratch, access: "none", timeoutMs: 5 * 60_000, maxTurns: 1 }
    );
    if (!result.ok) throw new Error(result.error ?? "Модель не ответила.");
    const items = parseAutoItems(result.text);
    const date = new Date(`${day}T20:00:00`);
    const loose: AutoItem[] = [];
    let n = 0;
    for (const item of items) {
      if (item.sensitive) continue;
      const card = item.project ? await deps.archive.find(item.project) : undefined;
      if (card) {
        const heading = item.kind === "decision" ? "Решения" : "Заметки";
        await deps.archive.addLine(card.slug, heading, `${item.text} _(автопамять)_`, date);
        report.saved.push({ n: ++n, text: item.text, where: `${card.name} → ${heading}` });
      } else {
        const { project: _project, ...rest } = item;
        loose.push(rest);
        report.saved.push({ n: ++n, text: item.text, where: `${AUTO_FOLDER}/${day}` });
      }
    }
    await appendToDayFile(deps.managedRoot, day, loose);
    for (const item of items.filter((entry) => entry.sensitive)) {
      report.pending.push({ n: ++n, text: item.text, kind: item.kind, ...(item.project ? { project: item.project } : {}) });
    }
    await writeReport(deps.workRoot, report);
    return report;
  } catch (error) {
    // Let the next run try again.
    await fs.rm(marker, { force: true });
    throw error;
  }
}

/** Every finished day of the last few that has not been remembered yet, oldest first. */
export async function catchUpAutoMemory(deps: AutoMemoryDeps): Promise<AutoReport[]> {
  const now = deps.now?.() ?? new Date();
  const reports: AutoReport[] = [];
  for (let back = CATCH_UP_DAYS; back >= 1; back -= 1) {
    const day = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back, 12));
    const report = await rememberDay(day, deps);
    if (report) reports.push(report);
  }
  return reports;
}

// ---- Telling the user and acting on "забудь / сохрани" -----------------------------------

export function reportText(report: AutoReport | undefined, options: { compact?: boolean } = {}): string {
  if (!report || (!report.saved.length && !report.pending.length)) return "";
  const lines: string[] = [];
  if (report.saved.length) {
    lines.push(`🧠 Запомнил из разговоров за ${report.day}:`);
    const shown = options.compact ? report.saved.slice(0, 8) : report.saved;
    lines.push(...shown.map((item) => `${item.n}. ${item.text} → ${item.where}`));
    if (shown.length < report.saved.length) lines.push(`…и ещё ${report.saved.length - shown.length}.`);
  }
  if (report.pending.length) {
    lines.push("", "Личное, не записал без спроса:");
    lines.push(...report.pending.map((item) => `${item.n}. ${item.text}`));
    lines.push("«сохрани из автопамяти N» — записать.");
  }
  if (report.saved.length) lines.push("Лишнее: «забудь из автопамяти N».");
  return lines.join("\n").trim();
}

export const AUTO_LIST_RE = /^(?:что\s+ты\s+(?:запомнил|записал)|автопамять|покажи\s+автопамять)\s*[?.!]?$/iu;
export const AUTO_ACTION_RE = /^(забудь|удали|сохрани|запиши)\s+из\s+автопамяти\s+([\d,\sи]+)\s*[.!]?$/iu;

/** Removes a saved line from the day file or the project card. */
async function removeLine(deps: Pick<AutoMemoryDeps, "managedRoot" | "archive">, report: AutoReport, text: string, where: string) {
  if (where.startsWith(`${AUTO_FOLDER}/`)) {
    const file = dayFile(deps.managedRoot, report.day);
    const content = await fs.readFile(file, "utf8").catch(() => "");
    const next = content
      .split("\n")
      .filter((line) => !(line.startsWith("- ") && line.slice(2).startsWith(text)))
      .join("\n");
    if (next !== content) await fs.writeFile(file, next, "utf8");
    return;
  }
  const card = await deps.archive.find(where.split(" → ")[0]!);
  if (card) await deps.archive.removeLine(card.slug, text);
}

export async function applyAutoAction(
  action: "forget" | "save",
  numbers: number[],
  deps: Pick<AutoMemoryDeps, "managedRoot" | "archive" | "workRoot">
): Promise<string> {
  const report = await readReport(deps.workRoot);
  if (!report) return "Автопамять пока ничего не записывала.";
  const done: string[] = [];
  for (const n of numbers) {
    if (action === "forget") {
      const item = report.saved.find((entry) => entry.n === n);
      if (!item) continue;
      await removeLine(deps, report, item.text, item.where);
      report.saved = report.saved.filter((entry) => entry.n !== n);
      done.push(item.text);
    } else {
      const item = report.pending.find((entry) => entry.n === n);
      if (!item) continue;
      const card = item.project ? await deps.archive.find(item.project) : undefined;
      if (card) {
        await deps.archive.addLine(card.slug, item.kind === "decision" ? "Решения" : "Заметки", item.text, new Date(`${report.day}T20:00:00`));
        report.saved.push({ n, text: item.text, where: `${card.name} → Заметки` });
      } else {
        await appendToDayFile(deps.managedRoot, report.day, [{ text: item.text, kind: item.kind, sensitive: true }]);
        report.saved.push({ n, text: item.text, where: `${AUTO_FOLDER}/${report.day}` });
      }
      report.pending = report.pending.filter((entry) => entry.n !== n);
      done.push(item.text);
    }
  }
  if (!done.length) return `Не нашёл таких номеров. ${reportText(report) || ""}`.trim();
  await writeReport(deps.workRoot, report);
  return action === "forget" ? `Забыл: ${done.join("; ")}.` : `Записал: ${done.join("; ")}.`;
}
