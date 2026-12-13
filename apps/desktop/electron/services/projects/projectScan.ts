import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AREAS, isArea, isStatus, type Area, type ProjectStatus } from "./projectArchive.js";

/**
 * Reading a project folder cheaply: everything that can be gathered locally (structure, README,
 * manifest, git history) is collected here without a model, capped to a few thousand characters,
 * and a model is asked once to turn it into a card. Code itself is never sent, nor secret files.
 */

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", "venv", ".venv", "env", "__pycache__",
  "Pods", "DerivedData", ".idea", ".vscode", "release", "coverage", "target", ".cache", ".turbo", ".gradle",
  "vendor", ".obsidian", ".trash", ".DS_Store", "dist-electron", ".pnpm-store", "tmp"
]);
const SECRET_RE = /^\.env|\.pem$|\.key$|\.p12$|^id_(rsa|ed25519)|credential|secret|token|password|\.keychain/i;
const TEXT_DOC_RE = /\.(md|txt)$/i;
const MAX_ENTRIES = 140;
const MAX_DIGEST = 14_000;

export function expandHome(folder: string): string {
  const trimmed = folder.trim().replace(/^["'«]|["'»]$/g, "");
  return path.resolve(trimmed.startsWith("~") ? path.join(os.homedir(), trimmed.slice(1)) : trimmed);
}

/** "~/Documents/x" instead of "/Users/name/Documents/x" in cards. */
export function tildePath(folder: string): string {
  const home = os.homedir();
  return folder === home || folder.startsWith(`${home}${path.sep}`) ? `~${folder.slice(home.length)}` : folder;
}

function git(folder: string, args: string[]): Promise<string> {
  return new Promise((resolve) =>
    execFile("git", ["-C", folder, ...args], { timeout: 10_000, maxBuffer: 1_000_000 }, (error, stdout) =>
      resolve(error ? "" : stdout.trim())
    )
  );
}

async function head(file: string, chars: number): Promise<string> {
  const handle = await fs.open(file, "r").catch(() => undefined);
  if (!handle) return "";
  try {
    const buffer = Buffer.alloc(chars * 3);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8").slice(0, chars).replace(/�+$/, "");
  } finally {
    await handle.close();
  }
}

interface Walk {
  lines: string[];
  extensions: Map<string, number>;
  files: number;
  newest: { mtimeMs: number; file: string };
  /** Files changed after `since` (relative paths), for the nightly update. */
  changed: string[];
}

async function walk(root: string, since = 0): Promise<Walk> {
  const result: Walk = { lines: [], extensions: new Map(), files: 0, newest: { mtimeMs: 0, file: "" }, changed: [] };
  const queue: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  let visited = 0;
  while (queue.length && visited < 4_000) {
    const { dir, depth } = queue.shift()!;
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name));
    for (const entry of entries) {
      visited += 1;
      if (entry.name.startsWith(".") && entry.name !== ".github") continue;
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full);
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (depth < 3) queue.push({ dir: full, depth: depth + 1 });
        if (depth < 3 && result.lines.length < MAX_ENTRIES) result.lines.push(`${"  ".repeat(depth)}${entry.name}/`);
        continue;
      }
      if (!entry.isFile() || SECRET_RE.test(entry.name)) continue;
      result.files += 1;
      const ext = path.extname(entry.name).toLowerCase() || "(без расширения)";
      result.extensions.set(ext, (result.extensions.get(ext) ?? 0) + 1);
      if (depth <= 2 && result.lines.length < MAX_ENTRIES) result.lines.push(`${"  ".repeat(depth)}${entry.name}`);
      const stat = await fs.stat(full).catch(() => undefined);
      if (!stat) continue;
      if (stat.mtimeMs > result.newest.mtimeMs) result.newest = { mtimeMs: stat.mtimeMs, file: rel };
      if (since && stat.mtimeMs > since && result.changed.length < 60) result.changed.push(rel);
    }
  }
  return result;
}

export interface FolderDigest {
  folder: string;
  text: string;
  fingerprint: string;
}

/** What the folder is, in at most ~14 000 characters, plus a fingerprint of its current state. */
export async function folderDigest(folder: string): Promise<FolderDigest> {
  const root = expandHome(folder);
  const stat = await fs.stat(root).catch(() => undefined);
  if (!stat?.isDirectory()) throw new Error(`Папка не найдена: ${folder}`);
  const tree = await walk(root);
  const parts: string[] = [`Папка: ${tildePath(root)}`, `Файлов: ${tree.files}`];
  const kinds = [...tree.extensions.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (kinds.length) parts.push(`Типы файлов: ${kinds.map(([ext, count]) => `${ext} ${count}`).join(", ")}`);
  if (tree.newest.file) {
    parts.push(`Последнее изменение: ${new Date(tree.newest.mtimeMs).toISOString().slice(0, 10)} (${tree.newest.file})`);
  }

  const headSha = await git(root, ["rev-parse", "HEAD"]);
  if (headSha) {
    const [remote, branch, log] = await Promise.all([
      git(root, ["remote", "get-url", "origin"]),
      git(root, ["branch", "--show-current"]),
      git(root, ["log", "-20", "--date=short", "--pretty=%ad %s"])
    ]);
    parts.push(`Git: ветка ${branch || "?"}${remote ? `, remote ${remote.replace(/\/\/[^@/]+@/, "//")}` : ""}`);
    if (log) parts.push(`Последние коммиты:\n${log}`);
  }

  const names = await fs.readdir(root).catch(() => [] as string[]);
  const readme = names.find((name) => /^readme(\.(md|txt|rst))?$/i.test(name));
  if (readme) parts.push(`README:\n${await head(path.join(root, readme), 3_500)}`);
  for (const doc of names.filter((name) => /^(claude|agents|gemini)\.md$/i.test(name)).slice(0, 2)) {
    parts.push(`${doc}:\n${await head(path.join(root, doc), 1_500)}`);
  }
  if (names.includes("package.json")) {
    try {
      const pkg = JSON.parse(await head(path.join(root, "package.json"), 20_000)) as Record<string, unknown>;
      const keys = (value: unknown) => (value && typeof value === "object" ? Object.keys(value).slice(0, 25).join(", ") : "");
      parts.push(
        `package.json: ${[pkg.name, pkg.description].filter(Boolean).join(" — ")}\nscripts: ${keys(pkg.scripts)}\ndependencies: ${keys(pkg.dependencies)}`
      );
    } catch {
      // Not valid JSON: skip it.
    }
  }
  for (const manifest of ["pyproject.toml", "Cargo.toml", "go.mod", "requirements.txt", "Package.swift"]) {
    if (names.includes(manifest)) parts.push(`${manifest}:\n${await head(path.join(root, manifest), 800)}`);
  }
  if (!readme) {
    // A folder of notes or documents: the beginning of a few of them says what it is about.
    for (const doc of names.filter((name) => TEXT_DOC_RE.test(name) && !SECRET_RE.test(name)).slice(0, 3)) {
      parts.push(`${doc}:\n${await head(path.join(root, doc), 1_000)}`);
    }
  }
  parts.push(`Структура:\n${tree.lines.join("\n")}`);
  return {
    folder: tildePath(root),
    text: parts.join("\n\n").slice(0, MAX_DIGEST),
    fingerprint: `${headSha || "nogit"}:${Math.round(tree.newest.mtimeMs)}`
  };
}

/** What changed since the last fingerprint: new commits and recently touched files. */
export async function folderChanges(folder: string, previous: string | undefined): Promise<{ text: string; fingerprint: string } | undefined> {
  const root = expandHome(folder);
  const [prevHead = "", prevTime = "0"] = (previous ?? "").split(":");
  const since = Number(prevTime) || 0;
  const tree = await walk(root, since);
  const headSha = await git(root, ["rev-parse", "HEAD"]);
  const fingerprint = `${headSha || "nogit"}:${Math.round(tree.newest.mtimeMs)}`;
  if (fingerprint === previous) return undefined;
  const parts = [`Папка: ${tildePath(root)}`];
  if (headSha && prevHead && prevHead !== "nogit" && prevHead !== headSha) {
    const log = await git(root, ["log", "--date=short", "--pretty=%ad %s", `${prevHead}..${headSha}`, "-40"]);
    if (log) parts.push(`Новые коммиты:\n${log}`);
    const stat = await git(root, ["diff", "--stat", "--stat-width=100", prevHead, headSha]);
    if (stat) parts.push(`Изменения по файлам:\n${stat.split("\n").slice(-25).join("\n")}`);
  }
  if (tree.changed.length) parts.push(`Изменённые файлы:\n${tree.changed.slice(0, 40).join("\n")}`);
  return { text: parts.join("\n\n").slice(0, 8_000), fingerprint };
}

// ---- Model prompts -------------------------------------------------------------------------

const AREA_LIST = Object.entries(AREAS)
  .map(([key, label]) => `${key} (${label})`)
  .join(", ");

export const SCAN_PROMPT = `Ты ведёшь Second Brain пользователя. Ниже выжимка одной папки на его Mac (структура, README,
история git). Составь карточку проекта на русском. Пиши конкретно и коротко, без воды, без выдумок:
если чего-то не видно из выжимки — так и пиши или оставь пустым.
Ответь ТОЛЬКО JSON:
{"name":"короткое название проекта","area":"одно из: ${AREA_LIST}","status":"active|paused|idea|done",
"summary":"одна строка до 140 символов: что это и на каком этапе",
"aliases":["другие названия, как его могут называть"],"tags":["3–6 тегов, lowercase"],
"essence":"2–4 предложения: что за проект, для кого, на чём сделан",
"state":"2–4 предложения: что уже готово, что в процессе (по коммитам и файлам)",
"nextSteps":["до 5 следующих шагов, если они видны (TODO, README, коммиты)"],
"decisions":["важные решения по стеку/архитектуре/продукту, если видны"]}`;

export const UPDATE_PROMPT = `Ты ведёшь Second Brain пользователя. Вот карточка проекта и что изменилось в его папке
с прошлой проверки. Ответь ТОЛЬКО JSON:
{"whatsNew":"1–2 предложения: что сделано (по коммитам и файлам), конкретно",
"state":"обновлённое «Состояние» (2–4 предложения) или null, если не изменилось",
"nextSteps":["обновлённые следующие шаги"] или null,
"summary":"обновлённая строка-описание до 140 символов или null"}`;

export interface ScannedCard {
  name: string;
  area: Area;
  status: ProjectStatus;
  summary: string;
  aliases: string[];
  tags: string[];
  essence: string;
  state: string;
  nextSteps: string[];
  decisions: string[];
}

function json(text: string): Record<string, unknown> {
  const match = text.match(/\{[\s\S]*\}/)?.[0];
  if (!match) throw new Error("Модель не вернула JSON.");
  return JSON.parse(match) as Record<string, unknown>;
}

const str = (value: unknown, max = 600) => (typeof value === "string" ? value.trim().slice(0, max) : "");
const list = (value: unknown, max: number) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())).map((item) => item.trim()).slice(0, max)
    : [];

export function parseScan(text: string, fallbackName: string): ScannedCard {
  const value = json(text);
  return {
    name: str(value.name, 60) || fallbackName,
    area: isArea(value.area) ? value.area : "other",
    status: isStatus(value.status) && value.status !== "dropped" ? value.status : "active",
    summary: str(value.summary, 160),
    aliases: list(value.aliases, 5),
    tags: list(value.tags, 6).map((tag) => tag.toLowerCase().replace(/^#/, "").replace(/\s+/g, "-")),
    essence: str(value.essence, 1_200),
    state: str(value.state, 1_200),
    nextSteps: list(value.nextSteps, 5),
    decisions: list(value.decisions, 6)
  };
}

export function parseUpdate(text: string): { whatsNew: string; state?: string; nextSteps?: string[]; summary?: string } {
  const value = json(text);
  return {
    whatsNew: str(value.whatsNew, 400),
    ...(str(value.state, 1_200) ? { state: str(value.state, 1_200) } : {}),
    ...(Array.isArray(value.nextSteps) ? { nextSteps: list(value.nextSteps, 5) } : {}),
    ...(str(value.summary, 160) ? { summary: str(value.summary, 160) } : {})
  };
}

export function checklist(items: string[]): string {
  return items.length ? items.map((item) => `- [ ] ${item}`).join("\n") : "—";
}

export function bullets(items: string[]): string {
  return items.length ? items.map((item) => `- ${item}`).join("\n") : "—";
}
