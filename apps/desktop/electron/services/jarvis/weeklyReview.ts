import { questionMarker, type AskedQuestion } from "./askedQuestion.js";
import { buildWeeklyPrompt, weeklyStatsMarkdown, type WeeklyStats } from "./briefs.js";
import { dayKey, weekKey, type JarvisVault } from "./jarvisVault.js";
import { nightRunsSince } from "./nightShift.js";

/** Sunday evening question; an answer up to the next morning still counts (12 h window). */
const weekly = questionMarker("weekly", 12 * 60 * 60_000);

/** The 7 days ending with `now`: daily checklists, night runs, evening reviews and the queue. */
export async function weeklyStats(vault: JarvisVault, workRoot: string, now: Date): Promise<WeeklyStats> {
  const days = Array.from(
    { length: 7 },
    (_, index) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + index)
  );
  const done = new Set<string>();
  const open = new Set<string>();
  let reviewedDays = 0;
  for (const date of days) {
    const day = dayKey(date);
    const [checklist, note] = await Promise.all([vault.dayChecklist(day), vault.readDaily(day)]);
    checklist.done.forEach((item) => done.add(item));
    checklist.open.forEach((item) => open.add(item));
    if (/^## Вечер\s*$/m.test(note)) reviewedDays += 1;
  }
  const runs = await nightRunsSince(workRoot, dayKey(days[0]!));
  const results = runs.flatMap((run) => run.results);
  return {
    from: days[0]!,
    to: days[6]!,
    done: [...done],
    open: [...open].filter((item) => !done.has(item)),
    nightDone: results.filter((result) => result.status === "done").length,
    nightTotal: results.length,
    nights: runs.filter((run) => run.results.length).length,
    reviewedDays,
    queued: (await vault.pendingNightTasks()).length
  };
}

/**
 * Builds the weekly question and writes the week's numbers to the weekly note
 * (Weekly/YYYY-Www.md, section "Итоги"). Returns the question and the week key.
 */
export async function composeWeeklyPrompt(input: {
  vault: JarvisVault;
  workRoot: string;
  now: Date;
}): Promise<{ text: string; week: string }> {
  const stats = await weeklyStats(input.vault, input.workRoot, input.now);
  const week = weekKey(input.now);
  await input.vault.upsertWeeklySection(week, "Итоги", weeklyStatsMarkdown(stats));
  return { text: buildWeeklyPrompt(stats), week };
}

export function markWeeklyAsked(workRoot: string, week: string, now: Date): Promise<void> {
  return weekly.markAsked(workRoot, week, now);
}

/** The weekly question still waiting for an answer, with when it was asked. */
export function weeklyQuestion(workRoot: string, now: Date): Promise<AskedQuestion | undefined> {
  return weekly.awaiting(workRoot, now);
}

export function markWeeklyDone(workRoot: string, week: string): Promise<void> {
  return weekly.markDone(workRoot, week);
}

export function weeklyDone(workRoot: string, week: string): Promise<boolean> {
  return weekly.isDone(workRoot, week);
}
