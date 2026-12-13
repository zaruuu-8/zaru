import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Deadline radar: finds dates that look like deadlines in project cards and recent notes
 * («до 20 декабря», «дедлайн 15.01», «deadline Dec 3», «сдать к 2027-01-10»), keeps the ones
 * the user named with «дедлайн …», and says which are close or have gone quiet.
 * Everything is local text matching; no model call.
 */

export interface Deadline {
  id: string;
  /** Local day, YYYY-MM-DD. */
  due: string;
  text: string;
  /** Where it was found: a project name, a note, or «вручную». */
  from: string;
  /** Vault-relative path when it came from a file. */
  path?: string;
  /** Project card last updated (ISO), for the «тишина» check. */
  lastTouched?: string;
  manual?: boolean;
}

export interface RadarItem extends Deadline {
  /** Whole days from today: 0 today, negative overdue. */
  days: number;
  /** Days since the project was last touched, when that is long for a close deadline. */
  quietDays?: number;
}

const MONTHS_RU: Record<string, number> = {
  янв: 1, фев: 2, мар: 3, апр: 4, ма: 5, июн: 6, июл: 7, авг: 8, сен: 9, окт: 10, ноя: 11, дек: 12
};
const MONTHS_EN: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

const RU_MONTH = "(января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря|янв|фев|мар|апр|июн|июл|авг|сент?|окт|ноя|дек)\\.?";
const EN_MONTH = "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?";
/** A word that makes a date a deadline rather than a log entry. */
const KEYWORD = /(?:^|[\s(,;:«"])(дедлайн|deadline|срок|сдать|сдача|сдаю|подать|подача|due|не позднее|не позже|успеть|до|к|by|until)\s*[:—-]?\s*$/i;
const LINE_KEYWORD = /дедлайн|deadline|срок сдачи|due date/i;

export function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function dayStart(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, m! - 1, d!);
}

export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((dayStart(toKey).getTime() - dayStart(fromKey).getTime()) / 86_400_000);
}

/** Without a year, the date nearest to now in the window [now − 60 days, now + 300 days]. */
function withYear(month: number, day: number, year: number | undefined, now: Date): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const make = (y: number) => {
    const date = new Date(y, month - 1, day);
    return date.getMonth() === month - 1 ? date : undefined;
  };
  if (year !== undefined) {
    const full = year < 100 ? 2000 + year : year;
    const date = make(full);
    return date ? dayKey(date) : undefined;
  }
  for (const y of [now.getFullYear(), now.getFullYear() + 1, now.getFullYear() - 1]) {
    const date = make(y);
    if (!date) continue;
    const diff = (date.getTime() - now.getTime()) / 86_400_000;
    if (diff >= -60 && diff <= 300) return dayKey(date);
  }
  return undefined;
}

function ruMonth(word: string): number | undefined {
  const w = word.toLowerCase().replace(/\.$/, "");
  if (w.startsWith("мая") || w === "май") return 5;
  if (w.startsWith("мар")) return 3;
  return MONTHS_RU[w.slice(0, 3)];
}

interface Found {
  due: string;
  index: number;
  end: number;
}

/** All dates in a line, with where they sit. */
function datesIn(line: string, now: Date): Found[] {
  const found: Found[] = [];
  const add = (due: string | undefined, match: RegExpExecArray) => {
    if (due) found.push({ due, index: match.index, end: match.index + match[0].length });
  };
  for (const m of line.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})\b/g)) add(withYear(+m[2]!, +m[3]!, +m[1]!, now), m as RegExpExecArray);
  for (const m of line.matchAll(/(?<![\d.])(\d{1,2})[./](\d{2})(?:[./](\d{2,4}))?(?![\d.]*\d)/g)) {
    add(withYear(+m[2]!, +m[1]!, m[3] ? +m[3] : undefined, now), m as RegExpExecArray);
  }
  for (const m of line.matchAll(new RegExp(`(?<![\\d])(\\d{1,2})\\s+${RU_MONTH}(?:\\s+(20\\d{2}))?`, "gi"))) {
    const month = ruMonth(m[2]!);
    if (month) add(withYear(month, +m[1]!, m[3] ? +m[3] : undefined, now), m as RegExpExecArray);
  }
  for (const m of line.matchAll(new RegExp(`\\b${EN_MONTH}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d{2}))?`, "gi"))) {
    const month = MONTHS_EN[m[1]!.toLowerCase().slice(0, 3)];
    if (month) add(withYear(month, +m[2]!, m[3] ? +m[3] : undefined, now), m as RegExpExecArray);
  }
  return found;
}

function cleanLine(line: string): string {
  return line
    .replace(/^\s*(?:[-*•]|\d+\.)\s+(?:\[[ x]\]\s+)?/i, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Deadline-looking dates in a piece of text: a keyword right before the date, or a «дедлайн» line. */
export function extractDeadlines(text: string, now: Date): Array<{ due: string; text: string }> {
  const out: Array<{ due: string; text: string }> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    // Done tasks don't need a radar.
    // Long paragraphs are stories about the past, not plans.
    if (!line || line.length > 280 || /^\s*[-*]\s+\[x\]/i.test(raw) || /~~.*~~/.test(line)) continue;
    const lineHasKeyword = LINE_KEYWORD.test(line);
    for (const date of datesIn(line, now)) {
      const before = line.slice(Math.max(0, date.index - 28), date.index);
      if (!lineHasKeyword && !KEYWORD.test(before)) continue;
      out.push({ due: date.due, text: cleanLine(line).slice(0, 220) });
    }
  }
  return out;
}

/** Sections of a project card worth reading: plans and state, not the change log. */
export const CARD_SECTIONS = ["Состояние", "Следующие шаги", "Заметки", "Суть"];

export interface RadarSource {
  /** Active project cards. */
  cards: () => Promise<Array<{ name: string; path: string; updated: string; sections: Map<string, string> }>>;
  /** Recent notes: vault-relative path and text. */
  notes: () => Promise<Array<{ path: string; text: string }>>;
}

export class DeadlineRadar {
  private readonly file: string;

  constructor(workRoot: string) {
    this.file = path.join(workRoot, "deadlines.json");
  }

  async manual(): Promise<Deadline[]> {
    const raw = await fs.readFile(this.file, "utf8").catch(() => "[]");
    try {
      const value = JSON.parse(raw) as unknown;
      return Array.isArray(value) ? (value as Deadline[]) : [];
    } catch {
      return [];
    }
  }

  private async saveManual(items: Deadline[]): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(items, null, 2), "utf8");
  }

  async add(text: string, due: string): Promise<Deadline> {
    const item: Deadline = { id: crypto.randomBytes(4).toString("hex"), due, text, from: "вручную", manual: true };
    await this.saveManual([...(await this.manual()), item]);
    return item;
  }

  /** Removes named deadlines whose text contains the words; returns what was removed. */
  async remove(about: string): Promise<Deadline[]> {
    const items = await this.manual();
    const needle = about.toLowerCase();
    const gone = items.filter((item) => item.text.toLowerCase().includes(needle));
    if (gone.length) await this.saveManual(items.filter((item) => !gone.includes(item)));
    return gone;
  }

  /** Everything from `fromDays` (negative = overdue) to `toDays` ahead, soonest first, without repeats. */
  async scan(source: RadarSource, now: Date, fromDays = -3, toDays = 30): Promise<RadarItem[]> {
    const today = dayKey(now);
    const all: Deadline[] = [...(await this.manual())];
    for (const card of await source.cards().catch(() => [])) {
      for (const heading of CARD_SECTIONS) {
        for (const found of extractDeadlines(card.sections.get(heading) ?? "", now)) {
          all.push({ id: "", ...found, from: card.name, path: card.path, lastTouched: card.updated });
        }
      }
    }
    for (const note of await source.notes().catch(() => [])) {
      for (const found of extractDeadlines(note.text, now)) {
        all.push({ id: "", ...found, from: path.basename(note.path, ".md"), path: note.path });
      }
    }
    const seen = new Set<string>();
    const items: RadarItem[] = [];
    for (const item of all) {
      const days = daysBetween(today, item.due);
      if (days < fromDays || days > toDays) continue;
      const key = `${item.due}|${item.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").slice(0, 80)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const id = item.id || crypto.createHash("sha1").update(key).digest("hex").slice(0, 10);
      const touchedDay = item.lastTouched
        ? /^\d{4}-\d{2}-\d{2}$/.test(item.lastTouched)
          ? item.lastTouched
          : dayKey(new Date(item.lastTouched))
        : undefined;
      const touched = touchedDay ? daysBetween(touchedDay, today) : undefined;
      // Close and nobody has touched the project for a while.
      const quiet = touched !== undefined && days <= 5 && touched >= 4 ? { quietDays: touched } : {};
      items.push({ ...item, id, days, ...quiet });
    }
    return items.sort((a, b) => a.due.localeCompare(b.due) || a.from.localeCompare(b.from));
  }
}

const RU_MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

export function dueLabel(item: Pick<RadarItem, "due" | "days">): string {
  const date = dayStart(item.due);
  const plain = `${date.getDate()} ${RU_MONTHS_GEN[date.getMonth()]}`;
  if (item.days === 0) return "сегодня";
  if (item.days === 1) return "завтра";
  if (item.days === 2) return "послезавтра";
  if (item.days < 0) return `просрочено (${plain})`;
  return item.days <= 7 ? `через ${item.days} дн. (${plain})` : plain;
}

/** The morning warning: what is due within `withinDays`, overdue, or close and quiet. */
export function radarWarning(items: RadarItem[], withinDays = 3): string | undefined {
  const close = items.filter((item) => item.days <= withinDays);
  if (!close.length) return undefined;
  const lines = close.slice(0, 8).map((item) => {
    const quiet = item.quietDays ? ` — по проекту тишина ${item.quietDays} дн.` : "";
    const from = item.manual ? "" : ` [${item.from}]`;
    return `• ${dueLabel(item)}: ${item.text}${from}${quiet}`;
  });
  const more = close.length > 8 ? `\n…и ещё ${close.length - 8}` : "";
  return `Радар дедлайнов:\n${lines.join("\n")}${more}`;
}

/** «дедлайн Nova Studio презентация 20 декабря» / «дедлайн 15.01 сдать курсовую». */
export function parseDeadlineCommand(text: string, now: Date): { text: string; due: string } | undefined {
  const m = /^(?:добавь\s+|поставь\s+|запиши\s+)?(?:дедлайн|deadline|срок)\s*[:—-]?\s+(.+)$/i.exec(text.trim());
  if (!m) return undefined;
  const body = m[1]!.trim();
  const relative = /(?:^|\s)(сегодня|завтра|послезавтра)(?=\s|$|[.,])/i.exec(body);
  let due: string | undefined;
  let rest = body;
  if (relative) {
    const shift = { сегодня: 0, завтра: 1, послезавтра: 2 }[relative[1]!.toLowerCase() as "сегодня"]!;
    due = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + shift));
    rest = body.replace(relative[0], " ");
  } else {
    const date = datesIn(body, now)[0];
    if (!date) return undefined;
    due = date.due;
    rest = body.slice(0, date.index) + " " + body.slice(date.end);
  }
  const clean = rest.replace(/\s+(?:до|к|на|by)\s*$/i, "").replace(/^\s*(?:до|к|на)\s+/i, "").replace(/\s+/g, " ").replace(/[.,:;—-]+\s*$/, "").trim();
  return clean ? { text: clean, due } : undefined;
}
