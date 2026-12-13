import fs from "node:fs/promises";
import path from "node:path";
import type { CalendarEvent } from "@zaru/shared";
import type { ReminderBook } from "./reminders.js";

/** The calendar is read at most this often (Calendar via JXA is slow). */
export const CALENDAR_SYNC_MS = 10 * 60_000;
export const CALENDAR_SOURCE = "calendar:";

function lead(minutes: number): string {
  if (minutes === 60) return "Через час";
  return `Через ${minutes} минут`;
}

/** One reminder per timed event of today that has not started yet: "Через 15 минут: Созвон (16:00)". */
export function calendarReminderItems(
  events: CalendarEvent[],
  minutes: number,
  now: Date
): Array<{ source: string; text: string; at: Date }> {
  return events
    .filter((event) => !event.allDay && Date.parse(event.startAt) > now.getTime())
    .map((event) => {
      const start = new Date(event.startAt);
      const time = `${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
      return {
        source: `${CALENDAR_SOURCE}${event.id}@${event.startAt}`,
        text: `${lead(minutes)}: ${event.title.trim()} (${time})`,
        at: new Date(start.getTime() - minutes * 60_000)
      };
    });
}

/**
 * Brings calendar reminders in step with today's events, at most every 10 minutes (Zaru and the
 * launchd runner share the stamp file). `enabled: false` cancels the pending ones.
 * Returns how many were added, or undefined when it was not time yet or the calendar could not be read.
 */
export async function syncCalendarReminders(input: {
  book: ReminderBook;
  workRoot: string;
  enabled: boolean;
  minutes: number;
  now: Date;
  read: () => Promise<CalendarEvent[] | undefined>;
}): Promise<number | undefined> {
  const { book, now } = input;
  if (!input.enabled) {
    if ((await book.active()).some((item) => item.source?.startsWith(CALENDAR_SOURCE))) {
      await book.syncSource(CALENDAR_SOURCE, [], now);
    }
    return undefined;
  }
  const stamp = path.join(input.workRoot, "calendar-sync");
  const last = await fs.stat(stamp).then((stat) => stat.mtimeMs).catch(() => 0);
  if (now.getTime() - last < CALENDAR_SYNC_MS) return undefined;
  // Stamp first: a slow read must not start another one on the next tick.
  await fs.mkdir(input.workRoot, { recursive: true });
  await fs.writeFile(stamp, now.toISOString(), "utf8");
  const events = await input.read().catch(() => undefined);
  if (!events) return undefined;
  return book.syncSource(CALENDAR_SOURCE, calendarReminderItems(events, input.minutes, now), now);
}
