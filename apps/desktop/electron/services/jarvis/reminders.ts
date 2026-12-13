import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Reminders: "напомни через 20 минут позвонить маме", "напомни завтра в 10 про встречу".
 * They live in <userData>/night/reminders.json so both Zaru and the launchd runner (Zaru closed)
 * can ring them. A reminder rings again every few minutes until the user taps «Принял».
 */
export interface Reminder {
  id: string;
  text: string;
  /** When it should ring (ISO). */
  at: string;
  createdAt: string;
  /** pending: not rung yet; ringing: rung, waiting for «Принял»; done: accepted or given up. */
  status: "pending" | "ringing" | "done";
  /** How many times it has rung. */
  rings: number;
  lastRingAt?: string;
  /** Repeating reminders move to their next time instead of finishing. */
  repeat?: Repeat;
  /** Where it came from when not typed by the user: "calendar:<event id>@<start>". */
  source?: string;
}

/** Times of day are minutes after midnight; weekdays 0 = Sunday. */
export type Repeat =
  | { every: "day"; time: number }
  | { every: "week"; days: number[]; time: number }
  | { every: "interval"; minutes: number; from: number; to: number };

/** Rings at most this many times, this far apart, then stops on its own. */
export const MAX_RINGS = 4;
export const RING_EVERY_MS = 5 * 60_000;
/** A reminder found more than this late (Mac asleep) still rings, but says it is late. */
const LATE_MS = 10 * 60_000;

const NUMBER_WORDS: Record<string, number> = {
  одну: 1, один: 1, одна: 1, две: 2, два: 2, три: 3, четыре: 4, пять: 5, шесть: 6, семь: 7, восемь: 8,
  девять: 9, десять: 10, пятнадцать: 15, двадцать: 20, тридцать: 30, сорок: 40, пятьдесят: 50
};

const UNIT_MS: Array<[RegExp, number]> = [
  [/^сек/, 1_000],
  [/^мин/, 60_000],
  [/^час/, 60 * 60_000],
  [/^(дн|ден|сут)/, 24 * 60 * 60_000],
  [/^недел/, 7 * 24 * 60 * 60_000]
];

const LEAD_RE = /^\s*(?:zaru|зару)?[,\s]*(?:пожалуйста\s+)?напомина(?:й|йте)|^\s*(?:zaru|зару)?[,\s]*(?:пожалуйста\s+)?напомни(?:те)?/iu;
const LEAD_FULL_RE = new RegExp(`(?:${LEAD_RE.source})(?:\\s+мне)?\\s+`, "iu");

const WEEKDAY_STEMS: Array<[RegExp, number]> = [
  [/^понедельн/, 1], [/^вторн/, 2], [/^сред/, 3], [/^четверг/, 4], [/^пятниц/, 5], [/^суббот/, 6], [/^воскресен/, 0]
];
const WEEKDAY_SHORT = ["вс", "пн", "вт", "ср", "чт", "пт", "сб"];
/** Repeating every few minutes or hours: only in the daytime unless said otherwise. */
const DEFAULT_WINDOW = { from: 9 * 60, to: 21 * 60 };

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

/** "в 8", "в 18:30", "в 9 вечера" → minutes after midnight. */
function timeOfDay(match: RegExpMatchArray | null): number | undefined {
  if (!match) return undefined;
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const part = match[3]?.toLowerCase();
  if ((part === "дня" || part === "вечера") && hour < 12) hour += 12;
  if (part === "ночи" && hour === 12) hour = 0;
  return hour > 23 || minute > 59 ? undefined : hour * 60 + minute;
}
const TIME_RE = /(?:^|\s)(?:в|к)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(?:ч|час\S*))?(?:\s+(утра|дня|вечера|ночи))?(?=\s|[.,!?]|$)/iu;

/** The next time a repeating reminder rings, strictly after `after`. */
export function nextOccurrence(repeat: Repeat, after: Date): Date {
  const day = (offset: number, minutes: number) =>
    new Date(after.getFullYear(), after.getMonth(), after.getDate() + offset, Math.floor(minutes / 60), minutes % 60);
  if (repeat.every === "interval") {
    const next = new Date(after.getTime() + repeat.minutes * 60_000);
    const minutes = next.getHours() * 60 + next.getMinutes();
    const sameDay = next.getDate() === after.getDate();
    if (sameDay && minutes >= repeat.from && minutes <= repeat.to) return next;
    // Outside the window: the window's start, today if it is still ahead, otherwise tomorrow.
    const start = day(0, repeat.from);
    return start > after ? start : day(1, repeat.from);
  }
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = day(offset, repeat.time);
    if (candidate <= after) continue;
    if (repeat.every === "week" && !repeat.days.includes(candidate.getDay())) continue;
    return candidate;
  }
  return day(1, repeat.every === "day" ? repeat.time : DEFAULT_WINDOW.from);
}

export function repeatLabel(repeat: Repeat): string {
  if (repeat.every === "day") return `каждый день в ${clock(repeat.time)}`;
  if (repeat.every === "interval") {
    const every = repeat.minutes % 60 === 0 ? `${repeat.minutes / 60} ч` : `${repeat.minutes} мин`;
    return `каждые ${every} с ${clock(repeat.from)} до ${clock(repeat.to)}`;
  }
  const days = [...repeat.days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const which =
    days.join() === "1,2,3,4,5" ? "по будням" : days.join() === "6,0" ? "по выходным" : `по ${days.map((d) => WEEKDAY_SHORT[d]).join(", ")}`;
  return `${which} в ${clock(repeat.time)}`;
}

/**
 * "каждый день в 8", "каждое утро", "по будням в 9", "по понедельникам и средам в 10",
 * "каждые 2 часа", "каждые 30 минут с 10 до 18". Returns the repeat and the rest of the text.
 */
function parseRepeat(input: string): { repeat: Repeat; rest: string } | undefined {
  let rest = input;
  const cut = (match: RegExpMatchArray) => {
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index! + match[0].length)}`.replace(/\s+/g, " ").trim();
  };

  const interval = rest.match(
    /(?:^|\s)кажд(?:ые|ый|ую)\s+(?:(\d+|[а-яё]+)\s+)?(полчаса|час\S*|мин\S*)(?=\s|[.,!?]|$)/iu
  );
  if (interval) {
    const unit = interval[2]!.toLowerCase();
    const raw = interval[1]?.toLowerCase();
    const count = raw === undefined ? 1 : /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (!count) return undefined;
    const minutes = unit === "полчаса" ? 30 : unit.startsWith("час") ? count * 60 : count;
    if (minutes < 5) return undefined;
    cut(interval);
    let window = DEFAULT_WINDOW;
    const range = rest.match(/(?:^|\s)с\s+(\d{1,2})(?:[:.](\d{2}))?\s+до\s+(\d{1,2})(?:[:.](\d{2}))?(?=\s|[.,!?]|$)/iu);
    if (range) {
      const from = Number(range[1]) * 60 + Number(range[2] ?? 0);
      const to = Number(range[3]) * 60 + Number(range[4] ?? 0);
      if (from < to && to <= 24 * 60) window = { from, to };
      cut(range);
    }
    return { repeat: { every: "interval", minutes, ...window }, rest };
  }

  let days: number[] | undefined;
  let defaultTime = 9 * 60;
  const daily = rest.match(/(?:^|\s)(каждый\s+день|ежедневно|каждое\s+утро|каждый\s+вечер|каждую\s+ночь)(?=\s|[.,!?]|$)/iu);
  const weekdays = rest.match(/(?:^|\s)по\s+(будням|рабочим\s+дням|выходным)(?=\s|[.,!?]|$)/iu);
  const named = rest.match(
    /(?:^|\s)(?:кажд(?:ый|ую|ое)|по)\s+((?:понедельн|вторн|сред|четверг|пятниц|суббот|воскресен)[а-яё]*(?:(?:\s*,\s*|\s+и\s+)(?:понедельн|вторн|сред|четверг|пятниц|суббот|воскресен)[а-яё]*)*)(?=\s|[.,!?]|$)/iu
  );
  if (daily) {
    const phrase = daily[1]!.toLowerCase();
    if (phrase.includes("вечер")) defaultTime = 21 * 60;
    cut(daily);
    days = [0, 1, 2, 3, 4, 5, 6];
  } else if (weekdays) {
    days = weekdays[1]!.toLowerCase() === "выходным" ? [6, 0] : [1, 2, 3, 4, 5];
    cut(weekdays);
  } else if (named) {
    days = named[1]!
      .toLowerCase()
      .split(/\s*,\s*|\s+и\s+/)
      .map((word) => WEEKDAY_STEMS.find(([re]) => re.test(word))?.[1])
      .filter((value): value is number => value !== undefined);
    cut(named);
  }
  if (!days?.length) return undefined;
  const timeMatch = rest.match(TIME_RE);
  const time = timeOfDay(timeMatch) ?? defaultTime;
  if (timeMatch) cut(timeMatch);
  const repeat: Repeat = days.length === 7 ? { every: "day", time } : { every: "week", days, time };
  return { repeat, rest };
}

function cleanText(rest: string): string {
  const text = rest
    .replace(/^(?:про|о|об|что(?:бы)?|насчёт|насчет)\s+/iu, "")
    .replace(/^[,:—-]\s*/, "")
    .replace(/[.!]+$/, "")
    .trim();
  return text && text[0]!.toUpperCase() + text.slice(1);
}

/** "напомни …" → what and when; undefined when the text is not a reminder or has no time. */
export function parseReminder(input: string, now: Date): { text: string; at: Date; repeat?: Repeat } | undefined {
  if (!LEAD_FULL_RE.test(input)) return undefined;
  let rest = input.replace(LEAD_FULL_RE, " ").replace(/\s+/g, " ").trim();
  const repeating = parseRepeat(rest);
  if (repeating) {
    const text = cleanText(repeating.rest);
    if (!text) return undefined;
    return { text, at: nextOccurrence(repeating.repeat, now), repeat: repeating.repeat };
  }
  let at: Date | undefined;

  const take = (re: RegExp, build: (match: RegExpMatchArray) => Date | undefined): void => {
    if (at) return;
    const match = rest.match(re);
    if (!match) return;
    const date = build(match);
    if (!date) return;
    at = date;
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index! + match[0].length)}`.replace(/\s+/g, " ").trim();
  };

  // через 20 минут / через пять минут / через час / через полчаса / через полтора часа
  take(/(?:^|\s)через\s+(полчаса|полтора\s+час\S*|(\d+|[а-яё]+)?\s*(сек\S*|мин\S*|час\S*|дн\S*|день|сут\S*|недел\S*))(?=\s|[.,!?]|$)/iu, (m) => {
    const phrase = m[1]!.toLowerCase();
    if (phrase === "полчаса") return new Date(now.getTime() + 30 * 60_000);
    if (phrase.startsWith("полтора")) return new Date(now.getTime() + 90 * 60_000);
    const raw = m[2]?.toLowerCase();
    const count = raw === undefined ? 1 : /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    const unit = UNIT_MS.find(([re]) => re.test(m[3]!.toLowerCase()))?.[1];
    if (!count || !unit) return undefined;
    return new Date(now.getTime() + count * unit);
  });

  // (сегодня|завтра|послезавтра)? в 18:30 / в 9 вечера / в 10 утра ; завтра (без времени → 9:00)
  take(
    /(?:^|\s)(?:(сегодня|завтра|послезавтра)\s+)?(?:в|к)\s+(\d{1,2})(?:[:.](\d{2}))?(?:\s*(?:ч|час\S*))?(?:\s+(утра|дня|вечера|ночи))?(?=\s|[.,!?]|$)/iu,
    (m) => {
      let hour = Number(m[2]);
      const minute = m[3] ? Number(m[3]) : 0;
      const part = m[4]?.toLowerCase();
      if (part === "дня" || part === "вечера") {
        if (hour < 12) hour += 12;
      } else if (part === "ночи" && hour === 12) hour = 0;
      if (hour > 23 || minute > 59) return undefined;
      const day = m[1]?.toLowerCase();
      const offset = day === "завтра" ? 1 : day === "послезавтра" ? 2 : 0;
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, minute);
      // "в 9" that already passed today means the next 9 (evening if it is still today and no part was said).
      if (!day && date <= now) {
        if (!part && hour < 12 && hour + 12 > now.getHours()) date.setHours(hour + 12);
        else date.setDate(date.getDate() + 1);
      }
      return date;
    }
  );
  take(/(?:^|\s)(завтра|послезавтра)(?:\s+(утром|днём|днем|вечером))?(?=\s|[.,!?]|$)/iu, (m) => {
    const offset = m[1]!.toLowerCase() === "завтра" ? 1 : 2;
    const hour = { утром: 9, днём: 13, днем: 13, вечером: 19 }[m[2]?.toLowerCase() ?? "утром"] ?? 9;
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, hour, 0);
  });

  if (!at) return undefined;
  const text = cleanText(rest);
  if (!text) return undefined;
  return { text, at };
}

/** "сегодня в 18:30", "завтра в 10:00", "12.12 в 09:00". */
export function whenLabel(at: Date, now: Date): string {
  const time = `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
  const days = Math.round(
    (new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime() -
      new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) /
      86_400_000
  );
  if (days === 0) return `сегодня в ${time}`;
  if (days === 1) return `завтра в ${time}`;
  if (days === 2) return `послезавтра в ${time}`;
  return `${String(at.getDate()).padStart(2, "0")}.${String(at.getMonth() + 1).padStart(2, "0")} в ${time}`;
}

/** What to say when a reminder rings. */
export function ringText(reminder: Reminder, now: Date): string {
  const late = now.getTime() - Date.parse(reminder.at) > LATE_MS && reminder.rings === 0;
  const again = reminder.rings > 0 ? " (ещё раз)" : "";
  if (reminder.source?.startsWith("calendar:")) return `📅 ${reminder.text}${again}`;
  return `⏰ Напоминание${again}: ${reminder.text}${late ? ` — было на ${whenLabel(new Date(reminder.at), now)}` : ""}`;
}

export class ReminderBook {
  private readonly file: string;

  constructor(workRoot: string) {
    this.file = path.join(workRoot, "reminders.json");
  }

  async list(): Promise<Reminder[]> {
    const raw = await fs.readFile(this.file, "utf8").catch(() => "[]");
    try {
      const value = JSON.parse(raw) as unknown;
      return Array.isArray(value) ? (value as Reminder[]) : [];
    } catch {
      return [];
    }
  }

  /** Reminders that are still to ring or waiting for «Принял», soonest first. */
  async active(): Promise<Reminder[]> {
    return (await this.list()).filter((item) => item.status !== "done").sort((a, b) => a.at.localeCompare(b.at));
  }

  async add(
    text: string,
    at: Date,
    now = new Date(),
    extra: { repeat?: Repeat; source?: string } = {}
  ): Promise<Reminder> {
    const reminder: Reminder = {
      id: crypto.randomBytes(5).toString("hex"),
      text,
      at: at.toISOString(),
      createdAt: now.toISOString(),
      status: "pending",
      rings: 0,
      ...(extra.repeat ? { repeat: extra.repeat } : {}),
      ...(extra.source ? { source: extra.source } : {})
    };
    await this.update((items) => [...items, reminder]);
    return reminder;
  }

  /**
   * Keeps the reminders from one source (the calendar) in step: adds the missing ones and
   * cancels pending ones that are gone or moved. Returns how many were added.
   */
  async syncSource(
    prefix: string,
    wanted: Array<{ source: string; text: string; at: Date }>,
    now: Date
  ): Promise<number> {
    let added = 0;
    await this.update((items) => {
      const keys = new Set(items.map((item) => item.source));
      const keep = new Set(wanted.map((item) => item.source));
      const next = items.map((item) =>
        item.source?.startsWith(prefix) && item.status === "pending" && !keep.has(item.source)
          ? { ...item, status: "done" as const }
          : item
      );
      for (const item of wanted) {
        if (keys.has(item.source) || item.at <= now) continue;
        added += 1;
        next.push({
          id: crypto.randomBytes(5).toString("hex"),
          text: item.text,
          at: item.at.toISOString(),
          createdAt: now.toISOString(),
          status: "pending",
          rings: 0,
          source: item.source
        });
      }
      return next;
    });
    return added;
  }

  /** Reminders that should ring now: first time when due, then every RING_EVERY_MS until accepted. */
  async due(now: Date): Promise<Reminder[]> {
    return (await this.list()).filter((item) => {
      if (item.status === "pending") return Date.parse(item.at) <= now.getTime();
      if (item.status === "ringing") {
        return item.rings < maxRings(item) && now.getTime() - Date.parse(item.lastRingAt ?? item.at) >= RING_EVERY_MS;
      }
      return false;
    });
  }

  /** Records a ring; after the last one the reminder stops by itself (a repeating one moves on). */
  async rang(id: string, now: Date): Promise<void> {
    await this.update((items) =>
      items.map((item) => {
        if (item.id !== id) return item;
        const rings = item.rings + 1;
        const rung = { ...item, rings, lastRingAt: now.toISOString(), status: "ringing" as const };
        return rings >= maxRings(item) ? finish(rung, now) : rung;
      })
    );
  }

  /** «Принял»: a one-off reminder is finished, a repeating one waits for its next time. */
  async accept(id: string, now = new Date()): Promise<Reminder | undefined> {
    let found: Reminder | undefined;
    await this.update((items) =>
      items.map((item) => {
        if (item.id !== id || item.status === "done") return item;
        found = item;
        return finish(item, now);
      })
    );
    return found;
  }

  /** Cancels a reminder for good, repeating ones included; returns it if it was still active. */
  async done(id: string): Promise<Reminder | undefined> {
    let found: Reminder | undefined;
    await this.update((items) =>
      items.map((item) => {
        if (item.id !== id || item.status === "done") return item;
        found = item;
        return { ...item, status: "done" };
      })
    );
    return found;
  }

  /** «Через 10 минут»: rings again later, counting from zero. */
  async snooze(id: string, now: Date, ms = 10 * 60_000): Promise<Reminder | undefined> {
    let found: Reminder | undefined;
    await this.update((items) =>
      items.map((item) => {
        if (item.id !== id) return item;
        found = { ...item, at: new Date(now.getTime() + ms).toISOString(), status: "pending", rings: 0 };
        delete found.lastRingAt;
        return found;
      })
    );
    return found;
  }

  /** True the first time a Telegram callback id is seen (the last 200 are kept). */
  async firstTap(callbackId: string): Promise<boolean> {
    const file = `${this.file.replace(/\.json$/, "")}-taps.json`;
    const seen = await fs
      .readFile(file, "utf8")
      .then((raw) => JSON.parse(raw) as string[])
      .catch(() => [] as string[]);
    if (seen.includes(callbackId)) return false;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify([...seen, callbackId].slice(-200)), "utf8");
    return true;
  }

  /** Writes atomically; finished reminders older than a week are dropped. */
  private async update(change: (items: Reminder[]) => Reminder[]): Promise<void> {
    const weekAgo = Date.now() - 7 * 86_400_000;
    const next = change(await this.list()).filter(
      (item) => item.status !== "done" || Date.parse(item.lastRingAt ?? item.at) > weekAgo
    );
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temp, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    await fs.rename(temp, this.file);
  }
}

/** Repeating every few minutes leaves no room for re-rings: those ring once. */
function maxRings(item: Reminder): number {
  // A meeting reminder rings twice at most: by the third time the meeting has begun.
  if (item.source?.startsWith("calendar:")) return 2;
  return item.repeat?.every === "interval" && item.repeat.minutes * 60_000 <= MAX_RINGS * RING_EVERY_MS ? 1 : MAX_RINGS;
}

/** One ring cycle is over: finish, or move a repeating reminder to its next time. */
function finish(item: Reminder, now: Date): Reminder {
  if (!item.repeat) return { ...item, status: "done" };
  const next: Reminder = { ...item, at: nextOccurrence(item.repeat, now).toISOString(), status: "pending", rings: 0 };
  delete next.lastRingAt;
  return next;
}

/**
 * A tap on «Принял» (done) or «+10 мин» (snooze). Telegram may deliver the same tap twice
 * (the launchd runner peeks while Zaru is closed, Zaru reads it again later), so each tap
 * is applied once. Returns the short answer for the button.
 */
export async function applyReminderTap(
  book: ReminderBook,
  tap: { callbackId: string; reminderId: string; action: "done" | "snooze" },
  now: Date
): Promise<string> {
  if (!(await book.firstTap(tap.callbackId))) return "Уже учтено";
  if (tap.action === "snooze") {
    return (await book.snooze(tap.reminderId, now)) ? "Напомню через 10 минут" : "Напоминание уже закрыто";
  }
  const accepted = await book.accept(tap.reminderId, now);
  if (!accepted) return "Уже закрыто";
  return accepted.repeat ? "Принято, до следующего раза" : "Принято";
}

/** Zaru touches this file while it runs; the launchd runner leaves reminders to Zaru when it is fresh. */
export function heartbeatFile(workRoot: string): string {
  return path.join(workRoot, "app-alive");
}

export async function appAlive(workRoot: string, now: Date, freshMs = 90_000): Promise<boolean> {
  const stat = await fs.stat(heartbeatFile(workRoot)).catch(() => undefined);
  return Boolean(stat && now.getTime() - stat.mtimeMs < freshMs);
}
