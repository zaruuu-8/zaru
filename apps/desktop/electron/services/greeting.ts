import type { CalendarEvent } from "@zaru/shared";

export interface GreetingInput {
  now: Date;
  /** Undefined when the calendar could not be read in time. */
  events?: CalendarEvent[] | undefined;
  brainReady: boolean;
  brainLabel: string;
  codexWaitingForApproval: number;
  codexRunning: number;
}

export function timeOfDayGreeting(now: Date): string {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return "Доброе утро";
  if (hour >= 12 && hour < 18) return "Добрый день";
  if (hour >= 18 && hour < 23) return "Добрый вечер";
  return "Доброй ночи";
}

export function plural(count: number, forms: [string, string, string]): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return forms[0];
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return forms[1];
  return forms[2];
}

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

/** A short spoken status: greeting, readiness, today's calendar and work waiting on the user. */
export function buildGreeting(input: GreetingInput): string {
  const parts = [`${timeOfDayGreeting(input.now)}. Готов к вашим заданиям.`];

  if (input.events) {
    const timed = input.events.filter((event) => !event.allDay);
    const upcoming = timed.find((event) => new Date(event.startAt) > input.now);
    if (!input.events.length) {
      parts.push("В календаре на сегодня пусто.");
    } else {
      const count = input.events.length;
      const summary = `В календаре на сегодня ${count} ${plural(count, ["событие", "события", "событий"])}`;
      parts.push(
        upcoming
          ? `${summary}, ближайшее — «${upcoming.title}» в ${clock(upcoming.startAt)}.`
          : `${summary}, больше встреч сегодня нет.`
      );
    }
  }

  if (input.codexWaitingForApproval > 0) {
    const count = input.codexWaitingForApproval;
    parts.push(
      `${count} ${plural(count, ["задача ждёт", "задачи ждут", "задач ждут"])} вашего одобрения.`
    );
  }
  if (input.codexRunning > 0) {
    const count = input.codexRunning;
    parts.push(`В работе ${count} ${plural(count, ["задача", "задачи", "задач"])}.`);
  }
  if (!input.brainReady) {
    parts.push(`Внимание: ${input.brainLabel} сейчас недоступен, проверьте настройки.`);
  }
  return parts.join(" ");
}
