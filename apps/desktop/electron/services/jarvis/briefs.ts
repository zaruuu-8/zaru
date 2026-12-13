import type { CalendarEvent } from "@zaru/shared";
import { plural, timeOfDayGreeting } from "../greeting.js";
import type { NightRun } from "./nightShift.js";

function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

const tasksWord = (count: number) => plural(count, ["задача", "задачи", "задач"]);

/** Spoken morning brief: how the night went, today's calendar, what is still open. */
export function buildMorningBrief(input: {
  now: Date;
  run?: NightRun | undefined;
  events?: CalendarEvent[] | undefined;
  openTasks: string[];
}): string {
  const parts = [`${timeOfDayGreeting(input.now)}.`];
  const run = input.run;
  if (run && run.results.length) {
    const done = run.results.filter((result) => result.status === "done");
    const failed = run.results.filter((result) => result.status === "failed");
    parts.push(`За ночь выполнено ${done.length} из ${run.results.length}.`);
    for (const result of done.slice(0, 3)) parts.push(result.summary);
    if (failed.length) {
      parts.push(`Не получилось: ${failed.map((result) => result.task).join(", ")}.`);
    }
    if (run.skipped > 0) {
      parts.push(
        `${run.skipped} ${plural(run.skipped, ["задача ждёт", "задачи ждут", "задач ждут"])} следующей ночи.`
      );
    }
    parts.push("Отчёты в папке Reports.");
  } else {
    parts.push("Ночью задач не было.");
  }
  if (input.events) {
    const timed = input.events.filter((event) => !event.allDay);
    if (!input.events.length) parts.push("В календаре на сегодня пусто.");
    else {
      const list = timed
        .slice(0, 3)
        .map((event) => `«${event.title}» в ${clock(event.startAt)}`)
        .join(", ");
      parts.push(
        `Сегодня ${input.events.length} ${plural(input.events.length, ["событие", "события", "событий"])}${list ? `: ${list}` : ""}.`
      );
    }
  }
  if (input.openTasks.length) {
    parts.push(
      `Открыто ${input.openTasks.length} ${tasksWord(input.openTasks.length)}, первая — ${input.openTasks[0]}.`
    );
  }
  return parts.join(" ");
}

/** Spoken evening review that ends with the question about tonight's tasks. */
export function buildEveningPrompt(input: {
  now: Date;
  done: string[];
  open: string[];
  nightDone: number;
  queued: number;
}): string {
  const parts = [`${timeOfDayGreeting(input.now)}. Давайте подведём итоги дня.`];
  if (input.done.length) parts.push(`Сделано: ${input.done.slice(0, 5).join(", ")}.`);
  if (input.open.length) parts.push(`Не закрыто: ${input.open.slice(0, 5).join(", ")}.`);
  if (!input.done.length && !input.open.length) {
    parts.push("Плана на сегодня в заметках не было.");
  }
  if (input.nightDone) parts.push(`Ночная смена сделала ${input.nightDone} ${tasksWord(input.nightDone)}.`);
  if (input.queued) parts.push(`В ночной очереди уже ${input.queued} ${tasksWord(input.queued)}.`);
  parts.push(
    "Как прошёл день? Что поставить на ночь? Перечислите задачи — я запишу их в ночную очередь."
  );
  return parts.join(" ");
}

/** "Поставь на ночь: X" / "Night task: X" → X. A local rule, so no Claude call is spent on it. */
export function parseNightTaskCommand(text: string): string | undefined {
  const match = text
    .trim()
    .match(
      /^(?:zaru[,\s]+|зару[,\s]+)?(?:поставь|добавь|запиши)?\s*(?:в\s+)?(?:на\s+ночь|ночную\s+очередь)\s*(?:задачу|задача)?\s*[:,—-]?\s+(.{3,})$/iu
    ) ??
    text.trim().match(/^(?:zaru[,\s]+)?(?:add\s+)?(?:a\s+)?night\s+task\s*[:,—-]?\s+(.{3,})$/iu);
  const task = match?.[1]?.trim().replace(/[.!]+$/, "");
  if (!task || task.endsWith("?")) return undefined;
  return task;
}

export const EVENING_EXTRACTION_PROMPT = [
  "You turn the user's spoken evening review into data for their assistant.",
  "Reply with ONLY a JSON object, no prose, in this shape:",
  '{"night_tasks": ["..."], "done_today": ["..."], "note": "..."}',
  "- night_tasks: concrete, self-contained tasks the user wants done overnight (research, drafts, plans, writing).",
  "  Rewrite each as a clear instruction in the user's language. Skip anything that would publish, send, buy or delete.",
  "- done_today: things the user says they finished today.",
  "- note: one or two sentences about how the day went, in the user's words, or empty."
].join("\n");

export interface EveningReply {
  nightTasks: string[];
  doneToday: string[];
  note: string;
}

export function parseEveningReply(text: string): EveningReply {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("No JSON in the evening extraction reply.");
  const value = JSON.parse(json) as {
    night_tasks?: unknown;
    done_today?: unknown;
    note?: unknown;
  };
  const list = (input: unknown) =>
    Array.isArray(input)
      ? input.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, 10)
      : [];
  return {
    nightTasks: list(value.night_tasks),
    doneToday: list(value.done_today),
    note: typeof value.note === "string" ? value.note.trim() : ""
  };
}

/** "2–8 декабря" / "30 ноября – 6 декабря" for the weekly review. */
export function weekRangeLabel(from: Date, to: Date): string {
  const month = (date: Date) => date.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
  return from.getMonth() === to.getMonth() ? `${from.getDate()}–${month(to)}` : `${month(from)} – ${month(to)}`;
}

export interface WeeklyStats {
  from: Date;
  to: Date;
  done: string[];
  open: string[];
  /** Night tasks done / attempted over the week, and how many nights ran. */
  nightDone: number;
  nightTotal: number;
  nights: number;
  /** Days of the week with an evening review in the daily note. */
  reviewedDays: number;
  queued: number;
}

/** The weekly question: what got done this week, and the goals for the next one. */
export function buildWeeklyPrompt(stats: WeeklyStats): string {
  const parts = [`Итоги недели, ${weekRangeLabel(stats.from, stats.to)}.`];
  if (stats.done.length) {
    parts.push(`Сделано ${stats.done.length}: ${stats.done.slice(0, 5).join(", ")}${stats.done.length > 5 ? " и другое" : ""}.`);
  }
  if (stats.open.length) {
    parts.push(`Не закрыто ${stats.open.length}: ${stats.open.slice(0, 5).join(", ")}${stats.open.length > 5 ? " и другое" : ""}.`);
  }
  if (!stats.done.length && !stats.open.length) parts.push("Задач в дневных заметках не было.");
  if (stats.nightTotal) {
    parts.push(
      `Ночная смена: ${stats.nightDone} из ${stats.nightTotal} за ${stats.nights} ${plural(stats.nights, ["ночь", "ночи", "ночей"])}.`
    );
  }
  parts.push(`Итоги дня подведены в ${stats.reviewedDays} из 7 дней.`);
  if (stats.queued) parts.push(`В ночной очереди ${stats.queued} ${tasksWord(stats.queued)}.`);
  parts.push("Что было главным на этой неделе? Какие 1–3 цели на следующую? Что поставить на ночь?");
  return parts.join(" ");
}

/** The same numbers as a Markdown section of the weekly note. */
export function weeklyStatsMarkdown(stats: WeeklyStats): string {
  const list = (items: string[], mark: string) => items.map((item) => `- [${mark}] ${item}`).join("\n");
  return [
    `**Неделя:** ${weekRangeLabel(stats.from, stats.to)}`,
    stats.done.length ? `**Сделано (${stats.done.length}):**\n${list(stats.done, "x")}` : "",
    stats.open.length ? `**Не закрыто (${stats.open.length}):**\n${list(stats.open, " ")}` : "",
    `**Ночная смена:** ${stats.nightDone} из ${stats.nightTotal}, ночей: ${stats.nights}`,
    `**Итоги дня подведены:** ${stats.reviewedDays} из 7`
  ]
    .filter(Boolean)
    .join("\n\n");
}

export const WEEKLY_EXTRACTION_PROMPT = [
  "You turn the user's weekly review into data for their assistant.",
  "Reply with ONLY a JSON object, no prose, in this shape:",
  '{"goals": ["..."], "night_tasks": ["..."], "note": "..."}',
  "- goals: the user's goals for next week, at most 3, short, in the user's language.",
  "- night_tasks: concrete, self-contained tasks the user wants done overnight (research, drafts, plans, writing).",
  "  Rewrite each as a clear instruction in the user's language. Skip anything that would publish, send, buy or delete.",
  "- note: one or two sentences on what mattered this week, in the user's words, or empty."
].join("\n");

export interface WeeklyReply {
  goals: string[];
  nightTasks: string[];
  note: string;
}

export function parseWeeklyReply(text: string): WeeklyReply {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("No JSON in the weekly extraction reply.");
  const value = JSON.parse(json) as { goals?: unknown; night_tasks?: unknown; note?: unknown };
  const list = (input: unknown, max: number) =>
    Array.isArray(input)
      ? input.filter((item): item is string => typeof item === "string" && item.trim() !== "").slice(0, max)
      : [];
  return {
    goals: list(value.goals, 3),
    nightTasks: list(value.night_tasks, 10),
    note: typeof value.note === "string" ? value.note.trim() : ""
  };
}
