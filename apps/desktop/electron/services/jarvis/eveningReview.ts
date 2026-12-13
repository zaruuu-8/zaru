import { questionMarker, type AskedQuestion } from "./askedQuestion.js";
import { buildEveningPrompt } from "./briefs.js";
import { dayKey, type JarvisVault } from "./jarvisVault.js";
import { latestNightRun } from "./nightShift.js";

/** The evening question goes out from launchd; the answer comes back through the bot (8 h window). */
const evening = questionMarker("evening", 8 * 60 * 60_000);

/** The evening question with today's checklist, night results and the queue. */
export async function composeEveningPrompt(input: {
  vault: JarvisVault;
  workRoot: string;
  now: Date;
}): Promise<string> {
  const today = dayKey(input.now);
  const [checklist, pending, run] = await Promise.all([
    input.vault.dayChecklist(today),
    input.vault.pendingNightTasks(),
    latestNightRun(input.workRoot, today)
  ]);
  return buildEveningPrompt({
    now: input.now,
    done: checklist.done,
    open: checklist.open,
    nightDone: run?.results.filter((result) => result.status === "done").length ?? 0,
    queued: pending.length
  });
}

/** Remembers that the question went out to Telegram, so the next message there is the answer. */
export function markEveningAsked(workRoot: string, now: Date): Promise<void> {
  return evening.markAsked(workRoot, dayKey(now), now);
}

/** The evening question still waiting for an answer, with when it was asked. */
export function eveningQuestion(workRoot: string, now: Date): Promise<AskedQuestion | undefined> {
  return evening.awaiting(workRoot, now);
}

/** The day whose evening question still waits for an answer, if any. */
export async function eveningAwaiting(workRoot: string, now: Date): Promise<string | undefined> {
  return (await evening.awaiting(workRoot, now))?.key;
}

/** The evening review for `day` is saved: no second question, no waiting for an answer. */
export function markEveningDone(workRoot: string, day: string): Promise<void> {
  return evening.markDone(workRoot, day);
}

export function eveningDone(workRoot: string, day: string): Promise<boolean> {
  return evening.isDone(workRoot, day);
}
