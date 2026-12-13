import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Weekly cleanup: a list of what clutters the vault — duplicate notes, empty notes, tasks left
 * unchecked for a month, projects with no movement. Nothing is changed by the scan; each fix is
 * the user's click, and «в корзину» moves the file to the vault's .trash (Obsidian's own, restorable).
 */

export type CleanupKind = "duplicate" | "empty" | "task" | "stale";

export interface CleanupItem {
  id: string;
  kind: CleanupKind;
  /** Vault-relative path of the note (or project card). */
  path: string;
  title: string;
  detail: string;
  /** duplicate: the copy that stays. */
  keep?: string;
  /** task: the exact line, to tick it. */
  line?: string;
  /** stale: the project card slug. */
  slug?: string;
}

export interface CleanupReport {
  generatedAt: string;
  items: CleanupItem[];
  scanned: number;
}

const SKIP_DIRS = /^(\.obsidian|\.trash|\.git|journal|crm|finance|templates?|шаблоны)$/i;
/** Imported chat logs and generated folders are rebuilt by Zaru; cleaning them by hand would come back. */
const SKIP_MANAGED = new Set(["Claude Code", "Codex", "Conversations", "ChatGPT", "Claude", "Agents", "Artifacts", "Memories", "Projects"]);

function bodyOf(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, "");
}

function meaningful(body: string): string {
  return body
    .replace(/^#{1,6}\s.*$/gm, "")
    .replace(/!\[\[[^\]]*\]\]/g, "IMG")
    .replace(/[—\-*_>\s]+/g, " ")
    .trim();
}

/**
 * What must match for two notes to be duplicates: every heading, word, number and link —
 * including which pictures are embedded. Only line-end spaces and blank lines may differ,
 * and the frontmatter (created dates, ids) is not compared.
 */
export function duplicateKey(text: string): string {
  return bodyOf(text)
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function itemId(kind: CleanupKind, ...parts: string[]): string {
  return crypto.createHash("sha1").update([kind, ...parts].join("|")).digest("hex").slice(0, 12);
}

export interface CleanupInput {
  root: string;
  managedFolder: string;
  cards: Array<{ slug: string; name: string; status: string; updated: string; path: string; archived: boolean }>;
  now: Date;
}

export async function scanVault(input: CleanupInput): Promise<CleanupReport> {
  const files: Array<{ rel: string; text: string; mtime: number; birth: number }> = [];
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (depth > 8 || files.length > 5000) return;
    for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const name = entry.name;
      if (name.startsWith(".") || SKIP_DIRS.test(name)) continue;
      if (rel === input.managedFolder && SKIP_MANAGED.has(name)) continue;
      const relPath = rel ? `${rel}/${name}` : name;
      if (entry.isDirectory()) await walk(path.join(dir, name), relPath, depth + 1);
      else if (name.endsWith(".md") && !name.startsWith("_")) {
        const full = path.join(dir, name);
        const stat = await fs.stat(full).catch(() => undefined);
        if (!stat || stat.size > 1_000_000) continue;
        files.push({ rel: relPath, text: await fs.readFile(full, "utf8"), mtime: stat.mtimeMs, birth: stat.birthtimeMs || stat.mtimeMs });
      }
    }
  };
  await walk(input.root, "", 0);

  const now = input.now.getTime();
  const day = 86_400_000;
  const items: CleanupItem[] = [];
  const title = (rel: string) => path.basename(rel, ".md");

  // Duplicates: exactly the same note body in more than one note; the oldest stays.
  const groups = new Map<string, typeof files>();
  for (const file of files) {
    if (meaningful(bodyOf(file.text)).length < 40) continue;
    const hash = crypto.createHash("sha1").update(duplicateKey(file.text)).digest("hex");
    groups.set(hash, [...(groups.get(hash) ?? []), file]);
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const [keep, ...extra] = [...group].sort((a, b) => a.birth - b.birth || a.rel.length - b.rel.length);
    for (const file of extra) {
      items.push({
        id: itemId("duplicate", file.rel),
        kind: "duplicate",
        path: file.rel,
        title: title(file.rel),
        detail: `Тот же текст, что в «${title(keep!.rel)}»`,
        keep: keep!.rel
      });
    }
  }

  // Empty notes, left alone for two days (a note being written right now is not empty).
  for (const file of files) {
    if (now - file.mtime < 2 * day) continue;
    const body = meaningful(bodyOf(file.text));
    if (body.length >= 20) continue;
    items.push({
      id: itemId("empty", file.rel),
      kind: "empty",
      path: file.rel,
      title: title(file.rel),
      detail: body ? `Почти пустая: «${body.slice(0, 40)}»` : "Пустая заметка"
    });
  }

  // Unchecked tasks in notes nobody has opened for a month.
  for (const file of files) {
    const idle = Math.floor((now - file.mtime) / day);
    if (idle < 30) continue;
    for (const line of file.text.split(/\r?\n/)) {
      const match = /^\s*[-*]\s+\[ \]\s+(.+)$/.exec(line);
      if (!match) continue;
      items.push({
        id: itemId("task", file.rel, line),
        kind: "task",
        path: file.rel,
        title: match[1]!.trim().slice(0, 160),
        detail: `«${title(file.rel)}» · не трогали ${idle} дн.`,
        line
      });
      if (items.filter((item) => item.kind === "task").length >= 60) break;
    }
  }

  // Projects marked «в работе» with no change for a month.
  for (const card of input.cards) {
    if (card.archived || card.status !== "active") continue;
    const idle = Math.floor((now - new Date(`${card.updated}T00:00:00`).getTime()) / day);
    if (!(idle >= 30)) continue;
    items.push({
      id: itemId("stale", card.slug),
      kind: "stale",
      path: card.path,
      title: card.name,
      detail: `«В работе», но без изменений ${idle} дн.`,
      slug: card.slug
    });
  }

  return { generatedAt: input.now.toISOString(), items, scanned: files.length };
}

/** Moves a note to the vault's .trash, keeping its folders (Obsidian restores from there). */
export async function moveToTrash(root: string, rel: string): Promise<string> {
  const source = path.resolve(root, rel);
  if (!source.startsWith(path.resolve(root) + path.sep) || !rel.endsWith(".md")) throw new Error("Не тот путь.");
  let target = path.join(root, ".trash", rel);
  await fs.mkdir(path.dirname(target), { recursive: true });
  for (let n = 2; await fs.stat(target).then(() => true, () => false); n += 1) {
    target = path.join(root, ".trash", rel.replace(/\.md$/, ` ${n}.md`));
  }
  await fs.rename(source, target);
  return path.relative(root, target);
}

/** Ticks one task line ("- [ ]" → "- [x]") if it is still there unchanged. */
export async function tickTask(root: string, rel: string, line: string): Promise<boolean> {
  const file = path.resolve(root, rel);
  if (!file.startsWith(path.resolve(root) + path.sep)) return false;
  const text = await fs.readFile(file, "utf8");
  const lines = text.split("\n");
  const index = lines.findIndex((item) => item.replace(/\r$/, "") === line);
  if (index === -1) return false;
  lines[index] = lines[index]!.replace("[ ]", "[x]");
  await fs.writeFile(file, lines.join("\n"), "utf8");
  return true;
}

export function cleanupSummary(report: CleanupReport): string {
  const count = (kind: CleanupKind) => report.items.filter((item) => item.kind === kind).length;
  const parts = [
    count("duplicate") && `${count("duplicate")} дубл.`,
    count("empty") && `${count("empty")} пустых`,
    count("task") && `${count("task")} забытых задач`,
    count("stale") && `${count("stale")} застывших проектов`
  ].filter(Boolean);
  return parts.length ? `Уборка: ${parts.join(", ")}.` : "Уборка: всё чисто.";
}

/** Brings a note back from .trash to where it was; refuses to overwrite a file that is there now. */
export async function restoreFromTrash(root: string, trashRel: string, originalRel: string): Promise<void> {
  const base = path.resolve(root);
  const from = path.resolve(root, trashRel);
  const to = path.resolve(root, originalRel);
  if (!from.startsWith(path.join(base, ".trash") + path.sep) || !to.startsWith(base + path.sep)) throw new Error("Не тот путь.");
  if (await fs.stat(to).then(() => true, () => false)) throw new Error(`На месте «${originalRel}» уже есть файл — верни вручную из .trash.`);
  await fs.mkdir(path.dirname(to), { recursive: true });
  await fs.rename(from, to);
}

/** Undoes tickTask: the ticked line goes back to "- [ ]". */
export async function untickTask(root: string, rel: string, line: string): Promise<boolean> {
  const file = path.resolve(root, rel);
  if (!file.startsWith(path.resolve(root) + path.sep)) return false;
  const ticked = line.replace("[ ]", "[x]");
  const text = await fs.readFile(file, "utf8");
  const lines = text.split("\n");
  const index = lines.findIndex((item) => item.replace(/\r$/, "") === ticked);
  if (index === -1) return false;
  lines[index] = line;
  await fs.writeFile(file, lines.join("\n"), "utf8");
  return true;
}
