import fs from "node:fs/promises";
import path from "node:path";
import { safeMemoryFilename } from "@zaru/memory";
import type { EngineHub } from "../engines/hub.js";
import { KINDS, redactSecrets, type AutoKind } from "../jarvis/autoMemory.js";
import { dayKey } from "../jarvis/jarvisVault.js";
import { AREAS, isArea, type Area, type ProjectArchive } from "../projects/projectArchive.js";

/**
 * Text the user hands over to keep: a ChatGPT answer pasted or forwarded to Telegram, a long note,
 * or the list of ChatGPT's own memories. One model call gives it a title, a summary and a place.
 */

export const INBOX_FOLDER = "Входящие";
export const PROFILE_FOLDER = "Обо мне";
const MAX_TEXT = 60_000;

export type SaveCommand =
  | { kind: "save"; text: string; project?: string; forwarded?: boolean }
  | { kind: "chatgptMemory"; text: string };

const HEAD = String.raw`^(?:zaru|зару)?[,\s]*(?:сохрани|запомни|запиши|сохранить)`;

/**
 * «сохрани: <текст>», «сохрани по проекту X: <текст>», «это моя память из ChatGPT: <список>».
 * Short notes ("запомни по проекту X: аренда 80к") are left to the project command.
 */
export function parseSaveCommand(input: string): SaveCommand | undefined {
  const text = input.trim();
  const memory = /^(?:вот\s+|это\s+)?(?:моя\s+)?память\s+(?:из\s+)?(?:chatgpt|чатгпт|чат\s*gpt|gpt)\s*[:.\n—-]?\s*([\s\S]{20,})$/iu.exec(text);
  if (memory) return { kind: "chatgptMemory", text: memory[1]!.trim() };
  const save = new RegExp(
    `${HEAD}(\\s*\\(переслано\\))?(?:\\s+(?:это|себе|в\\s+brain|в\\s+мозг))?(?:\\s+(?:в|по|для|к)\\s+проект\\S*\\s+([^:\\n]+?))?\\s*(?::|\\n)\\s*([\\s\\S]+)$`,
    "iu"
  ).exec(text);
  if (!save) return undefined;
  const forwarded = Boolean(save[1]);
  const body = save[3]!.trim();
  // A one-liner is a quick note: the project command or the memory skill takes it. Forwards are always saved.
  if (!forwarded && body.length < 280 && !body.includes("\n")) return undefined;
  return { kind: "save", text: body, ...(save[2] ? { project: save[2].trim() } : {}), ...(forwarded ? { forwarded } : {}) };
}

interface SaveDigest {
  title: string;
  summary: string;
  area: Area;
  project?: string;
  tags: string[];
  points: string[];
}

function json(text: string): Record<string, unknown> {
  const match = text.match(/\{[\s\S]*\}/)?.[0];
  if (!match) throw new Error("Модель не вернула JSON.");
  return JSON.parse(match) as Record<string, unknown>;
}

const strings = (value: unknown, max: number) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()).slice(0, max) : [];

export function parseSaveDigest(text: string): SaveDigest {
  const value = json(text);
  const project = typeof value.project === "string" && value.project.trim() ? value.project.trim() : undefined;
  return {
    title: (typeof value.title === "string" ? value.title.trim() : "").slice(0, 80) || "Заметка",
    summary: (typeof value.summary === "string" ? value.summary.trim() : "").slice(0, 300),
    area: isArea(value.area) ? value.area : "other",
    ...(project ? { project } : {}),
    tags: strings(value.tags, 5).map((tag) => tag.toLowerCase().replace(/^#/, "").replace(/\s+/g, "-")),
    points: strings(value.points, 8)
  };
}

export interface SaveDeps {
  hub: EngineHub;
  archive: ProjectArchive;
  managedRoot: string;
  scratch: string;
  now?: () => Date;
}

async function ask(deps: SaveDeps, prompt: string, reason: string): Promise<string> {
  await fs.mkdir(deps.scratch, { recursive: true });
  const result = await deps.hub.run(
    { kind: "chat", complexity: 2, reason },
    { prompt, cwd: deps.scratch, access: "none", timeoutMs: 8 * 60_000, maxTurns: 1 }
  );
  if (!result.ok) throw new Error(result.error ?? "Модель не ответила.");
  return result.text;
}

async function writeNew(file: string, text: string): Promise<string> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  let target = file;
  for (let n = 2; await fs.stat(target).then(() => true, () => false); n += 1) {
    target = file.replace(/\.md$/, ` ${n}.md`);
  }
  await fs.writeFile(target, text, "utf8");
  return target;
}

/** Files a text into Входящие with a summary, and links it from the project card. */
export async function saveText(
  input: { text: string; project?: string; forwarded?: boolean; image?: string },
  deps: SaveDeps
): Promise<{ rel: string; title: string; project?: string; area: Area }> {
  const now = deps.now?.() ?? new Date();
  const text = redactSecrets(input.text).slice(0, MAX_TEXT);
  const cards = (await deps.archive.list()).filter((card) => !card.archived);
  const what = input.image
    ? " (это текст, распознанный со скриншота: возможны ошибки распознавания, кусочки интерфейса)"
    : input.forwarded
      ? " (переслал в Telegram, часто это ответ ChatGPT)"
      : "";
  const prompt = `Пользователь сохраняет текст в свой Second Brain${what}.
Дай ему место. Ответь ТОЛЬКО JSON:
{"title":"короткий заголовок до 60 символов","summary":"1–2 предложения: что это и зачем пригодится",
"area":"одно из: ${Object.keys(AREAS).join(", ")}","project":"название проекта из списка или null",
"tags":["2–4 тега"],"points":["до 6 ключевых пунктов: выводы, решения, цифры, шаги"]}
${input.project ? `Пользователь сам указал проект: «${input.project}».` : ""}
Проекты: ${cards.length ? cards.map((card) => [card.name, ...card.aliases].join(" / ")).join("; ") : "нет"}

Текст:
${text.slice(0, 20_000)}`;
  const digest = parseSaveDigest(await ask(deps, prompt, "save text"));
  const card = (input.project ? await deps.archive.find(input.project) : undefined) ?? (digest.project ? await deps.archive.find(digest.project) : undefined);
  const area = card?.area ?? digest.area;
  const day = dayKey(now);
  const name = `${day} ${safeMemoryFilename(digest.title).replace(/\.md$/, "").slice(0, 70)}.md`;
  // A screenshot sits next to its note in Входящие/Скриншоты and is shown at the top.
  let embed = "";
  if (input.image) {
    const stamp = `${day} ${String(now.getHours()).padStart(2, "0")}-${String(now.getMinutes()).padStart(2, "0")}-${String(now.getSeconds()).padStart(2, "0")}`;
    const imageFile = path.join(deps.managedRoot, INBOX_FOLDER, "Скриншоты", `Скриншот ${stamp}.png`);
    await fs.mkdir(path.dirname(imageFile), { recursive: true });
    await fs.copyFile(input.image, imageFile);
    embed = `![[${path.basename(imageFile)}]]\n\n`;
  }
  const body = `---
type: saved-text
source: ${input.image ? "screenshot" : input.forwarded ? "telegram-forward" : "zaru-chat"}
created: ${day}
area: ${area}
${card ? `project: ${JSON.stringify(`[[${card.name}]]`)}\n` : ""}tags: [${["входящие", ...(input.image ? ["скриншот"] : []), ...digest.tags].join(", ")}]
---

# ${digest.title}

${embed}${digest.summary}
${digest.points.length ? `\n## Главное\n\n${digest.points.map((point) => `- ${point}`).join("\n")}\n` : ""}
## ${input.image ? "Текст со скриншота" : "Текст"}

${text}
`;
  const file = await writeNew(path.join(deps.managedRoot, INBOX_FOLDER, name), body);
  const rel = path.relative(path.dirname(deps.managedRoot), file).split(path.sep).join("/");
  if (card) {
    await deps.archive.addLine(card.slug, "Заметки", `${digest.summary || digest.title} ([[${rel.replace(/\.md$/, "")}|${digest.title}]])`, now);
  }
  return { rel, title: digest.title, ...(card ? { project: card.name } : {}), area };
}

// ---- ChatGPT's own memories --------------------------------------------------------------

/** Where a memory list came from: ChatGPT's memories, Codex's or Claude Code's memory files. */
export interface MemorySource {
  /** "ChatGPT", "Codex", "Claude Code" */
  label: string;
  key: string;
  hint: string;
}

export const CHATGPT_MEMORY: MemorySource = {
  label: "ChatGPT",
  key: "chatgpt",
  hint: "Перенесено из ChatGPT (Настройки → Personalization → Manage memories)"
};

/** Sorts ChatGPT's saved memories by area and project into Обо мне/Память из ChatGPT.md. */
export async function importChatgptMemory(
  raw: string,
  deps: SaveDeps,
  source: MemorySource = CHATGPT_MEMORY
): Promise<{ facts: number; projectLines: number; rel: string }> {
  const now = deps.now?.() ?? new Date();
  const text = redactSecrets(raw).slice(0, 60_000);
  const cards = (await deps.archive.list()).filter((card) => !card.archived);
  const prompt = `Это сохранённая память ${source.label} о пользователе (заметки о нём и его работе). Разложи её для Second Brain.
Бери только то, что про самого человека, его учёбу, работу, карьеру, проекты и предпочтения; технические детали кода опусти.
Каждый факт перепиши коротко и самодостаточно, от третьего лица, без повторов. Сферы: ${Object.entries(AREAS)
    .map(([key, label]) => `${key} (${label})`)
    .join(", ")}; для фактов о самом человеке (характер, предпочтения, привычки, где живёт) — personal.
project — название проекта из списка, если факт про него, иначе null. kind: fact|decision|plan|person|idea.
Пароли, коды и номера — пропусти.
Проекты: ${cards.length ? cards.map((card) => [card.name, ...card.aliases].join(" / ")).join("; ") : "нет"}
Ответь ТОЛЬКО JSON: {"facts":[{"text":"...","area":"personal","project":null,"kind":"fact"}]}

Память:
${text}`;
  const value = json(await ask(deps, prompt, `${source.key} memory`));
  const facts = (Array.isArray(value.facts) ? value.facts : []).flatMap((rawFact) => {
    const fact = rawFact as Record<string, unknown>;
    const body = typeof fact.text === "string" ? redactSecrets(fact.text.trim()).slice(0, 400) : "";
    if (!body) return [];
    return [
      {
        text: body,
        area: isArea(fact.area) ? fact.area : ("personal" as Area),
        project: typeof fact.project === "string" && fact.project.trim() ? fact.project.trim() : undefined,
        kind: KINDS.has(fact.kind as AutoKind) ? (fact.kind as AutoKind) : ("fact" as AutoKind)
      }
    ];
  });
  if (!facts.length) throw new Error("Не нашёл в тексте фактов памяти.");

  let projectLines = 0;
  const groups = new Map<Area, string[]>();
  for (const fact of facts) {
    const card = fact.project ? await deps.archive.find(fact.project) : undefined;
    if (card) {
      await deps.archive.addLine(card.slug, fact.kind === "decision" ? "Решения" : "Заметки", `${fact.text} _(из памяти ${source.label})_`, now);
      projectLines += 1;
    }
    const area = card?.area ?? fact.area;
    groups.set(area, [...(groups.get(area) ?? []), `- ${fact.text}${card ? ` ([[${card.name}]])` : ""}`]);
  }
  const order = Object.keys(AREAS) as Area[];
  const sections = order
    .filter((area) => groups.has(area))
    .map((area) => `## ${area === "personal" ? "Обо мне" : AREAS[area]}\n\n${groups.get(area)!.join("\n")}`);
  const file = path.join(deps.managedRoot, PROFILE_FOLDER, `Память из ${source.label}.md`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(
    file,
    `---
type: profile
source: ${source.key}-memory
updated: ${dayKey(now)}
tags: [профиль, ${source.key}]
---

# Память из ${source.label}

> ${source.hint} ${dayKey(now)}. При новом переносе файл пересобирается.

${sections.join("\n\n")}
`,
    "utf8"
  );
  const rel = path.relative(path.dirname(deps.managedRoot), file).split(path.sep).join("/");
  return { facts: facts.length, projectLines, rel };
}
