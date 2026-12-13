import fs from "node:fs/promises";
import path from "node:path";
import type { NightQueueItem } from "@zaru/shared";

export type { NightQueueItem };

/**
 * Jarvis files inside the managed Zaru folder of the Obsidian Vault:
 *   Night Queue.md            tasks for the night shift (checkboxes)
 *   Daily/YYYY-MM-DD.md       one note per day: morning brief, evening review
 *   Weekly/YYYY-Www.md        one note per ISO week: weekly review and goals
 *   Reports/YYYY-MM-DD/*.md   one report per night task (+ produced files)
 * Everything here is plain Markdown the user can edit in Obsidian.
 */
export const NIGHT_QUEUE_FILE = "Night Queue.md";

export function dayKey(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** ISO week of a local date, e.g. "2026-W50" (weeks start on Monday). */
export function weekKey(date: Date): string {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const weekday = (day.getDay() + 6) % 7; // Monday = 0
  day.setDate(day.getDate() - weekday + 3); // Thursday of this week decides the year
  const year = day.getFullYear();
  const firstThursday = new Date(year, 0, 4);
  firstThursday.setDate(firstThursday.getDate() - ((firstThursday.getDay() + 6) % 7) + 3);
  const week = 1 + Math.round((day.getTime() - firstThursday.getTime()) / (7 * 24 * 60 * 60_000));
  return `${year}-W${String(week).padStart(2, "0")}`;
}

export function slugify(text: string, maxLength = 60): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLength)
    .replace(/-+$/g, "");
  return slug || "task";
}

const QUEUE_HEADER = `# Night Queue

Задачи на ночную смену. Добавляйте строки \`- [ ] задача\` — Zaru выполнит их ночью
и положит отчёты в Reports/. Выполненные отмечаются [x], неудачные — [!].

`;

const ITEM = /^- \[( |x|X|!)\] (.+?)\s*$/;

export class JarvisVault {
  constructor(private readonly root: string) {}

  get rootPath(): string {
    return this.root;
  }

  // ---- Night queue -------------------------------------------------------

  async readNightQueue(): Promise<NightQueueItem[]> {
    const markdown = await this.read(NIGHT_QUEUE_FILE);
    return markdown
      .split("\n")
      .map((line) => line.match(ITEM))
      .filter((match): match is RegExpMatchArray => Boolean(match))
      .map((match) => ({
        text: stripMarks(match[2]!),
        status: match[1] === " " ? "pending" : match[1] === "!" ? "failed" : "done"
      }));
  }

  async pendingNightTasks(): Promise<string[]> {
    return (await this.readNightQueue())
      .filter((item) => item.status === "pending")
      .map((item) => item.text);
  }

  async addNightTasks(tasks: string[]): Promise<string[]> {
    const clean = tasks.map((task) => task.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!clean.length) return [];
    let markdown = await this.read(NIGHT_QUEUE_FILE);
    if (!markdown.trim()) markdown = QUEUE_HEADER;
    if (!markdown.endsWith("\n")) markdown += "\n";
    markdown += clean.map((task) => `- [ ] ${task}`).join("\n") + "\n";
    await this.write(NIGHT_QUEUE_FILE, markdown);
    return clean;
  }

  /** Marks the first pending line with this text as done or failed, with a note (e.g. a report link). */
  async markNightTask(text: string, status: "done" | "failed", note: string): Promise<void> {
    const markdown = await this.read(NIGHT_QUEUE_FILE);
    const lines = markdown.split("\n");
    const index = lines.findIndex((line) => {
      const match = line.match(ITEM);
      return match?.[1] === " " && stripMarks(match[2]!) === text;
    });
    if (index < 0) return;
    lines[index] = `- [${status === "done" ? "x" : "!"}] ${text}${NOTE_MARK}${note}`;
    await this.write(NIGHT_QUEUE_FILE, lines.join("\n"));
  }

  // ---- Daily note ---------------------------------------------------------

  dailyPath(day: string): string {
    return path.posix.join("Daily", `${day}.md`);
  }

  async readDaily(day: string): Promise<string> {
    return this.read(this.dailyPath(day));
  }

  /** Creates or replaces a `## heading` section of the day's note, keeping everything else. */
  async upsertDailySection(day: string, heading: string, body: string): Promise<string> {
    const file = this.dailyPath(day);
    let markdown = await this.read(file);
    if (!markdown.trim()) {
      markdown = `---\ntype: dailyNote\ntitle: ${day}\ncreated_at: ${new Date().toISOString()}\n---\n# ${day}\n`;
    }
    await this.write(file, upsertSection(markdown, heading, body));
    return file;
  }

  weeklyPath(week: string): string {
    return path.posix.join("Weekly", `${week}.md`);
  }

  async readWeekly(week: string): Promise<string> {
    return this.read(this.weeklyPath(week));
  }

  /** Creates or replaces a `## heading` section of the week's note. */
  async upsertWeeklySection(week: string, heading: string, body: string): Promise<string> {
    const file = this.weeklyPath(week);
    let markdown = await this.read(file);
    if (!markdown.trim()) {
      markdown = `---\ntype: weeklyNote\ntitle: ${week}\ncreated_at: ${new Date().toISOString()}\n---\n# ${week}\n`;
    }
    await this.write(file, upsertSection(markdown, heading, body));
    return file;
  }

  /** Checklist items from today's notes (the daily note plus legacy "YYYY-MM-DD Plan" notes). */
  async dayChecklist(day: string): Promise<{ done: string[]; open: string[] }> {
    const done: string[] = [];
    const open: string[] = [];
    let files: string[] = [];
    try {
      files = (await fs.readdir(path.join(this.root, "Daily"))).filter(
        (file) => file.startsWith(day) && file.endsWith(".md")
      );
    } catch {
      files = [];
    }
    for (const file of files) {
      const markdown = await this.read(path.posix.join("Daily", file));
      for (const line of markdown.split("\n")) {
        const match = line.match(/^\s*- \[( |x|X)\] (.+)$/);
        if (!match) continue;
        const item = match[2]!.trim();
        const list = match[1] === " " ? open : done;
        if (!list.includes(item)) list.push(item);
      }
    }
    return { done, open };
  }

  // ---- Reports ------------------------------------------------------------

  async writeReport(day: string, slug: string, markdown: string): Promise<string> {
    const file = path.posix.join("Reports", day, `${slug}.md`);
    await this.write(file, markdown);
    return file;
  }

  async copyIntoReports(day: string, slug: string, source: string): Promise<string> {
    const relative = path.posix.join("Reports", day, slug, path.basename(source));
    const target = this.resolve(relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
    return relative;
  }

  // ---- helpers --------------------------------------------------------------

  private resolve(relative: string): string {
    const target = path.resolve(this.root, relative);
    if (target !== this.root && !target.startsWith(this.root + path.sep)) {
      throw new Error(`Path escapes the managed folder: ${relative}`);
    }
    return target;
  }

  private async read(relative: string): Promise<string> {
    try {
      return await fs.readFile(this.resolve(relative), "utf8");
    } catch {
      return "";
    }
  }

  private async write(relative: string, markdown: string): Promise<void> {
    const target = this.resolve(relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    // Write-then-rename so Obsidian never sees a half-written note.
    const temporary = `${target}.zaru-tmp`;
    await fs.writeFile(temporary, markdown, "utf8");
    await fs.rename(temporary, target);
  }
}

/** Separates a task from the note Zaru appends after running it (so task text may contain dashes). */
const NOTE_MARK = " · 🌙 ";

function stripMarks(text: string): string {
  const index = text.indexOf(NOTE_MARK.trim());
  return (index >= 0 ? text.slice(0, index) : text).replace(/\s*·\s*$/, "").trim();
}

export function upsertSection(markdown: string, heading: string, body: string): string {
  const lines = markdown.replace(/\s+$/, "").split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  const section = [`## ${heading}`, "", body.trim(), ""];
  let result: string[];
  if (start < 0) result = [...lines, "", ...section];
  else {
    let end = lines.findIndex((line, index) => index > start && /^#{1,2} /.test(line));
    if (end < 0) end = lines.length;
    result = [...lines.slice(0, start), ...section, ...lines.slice(end)];
  }
  return `${result.join("\n").replace(/\s+$/, "")}\n`;
}
