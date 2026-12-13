import fs from "node:fs/promises";
import path from "node:path";
import type { CalendarEvent } from "@zaru/shared";
import { buildMorningBrief } from "./briefs.js";
import { dayKey, type JarvisVault } from "./jarvisVault.js";
import { latestNightRun } from "./nightShift.js";
import { readReport, reportText } from "./autoMemory.js";

/** One morning brief per day: the marker is shared by the app's greeting and the launchd run. */
function marker(workRoot: string, day: string): string {
  return path.join(workRoot, `morning-${day}.done`);
}

export async function morningDelivered(workRoot: string, day: string): Promise<boolean> {
  return fs
    .stat(marker(workRoot, day))
    .then(() => true)
    .catch(() => false);
}

/**
 * Builds the morning brief (night results, today's calendar, open tasks), writes it to
 * today's daily note and marks the day as delivered. Returns the brief text.
 */
export async function composeMorningBrief(input: {
  vault: JarvisVault;
  /** <userData>/night: night run summaries and the delivered markers. */
  workRoot: string;
  now: Date;
  events?: CalendarEvent[] | undefined;
  /** Extra blocks (career…) appended after the brief. */
  extra?: string | undefined;
}): Promise<string> {
  const today = dayKey(input.now);
  const yesterday = dayKey(new Date(input.now.getTime() - 24 * 60 * 60_000));
  const [run, checklist] = await Promise.all([
    latestNightRun(input.workRoot, yesterday),
    input.vault.dayChecklist(today)
  ]);
  const brief = buildMorningBrief({ now: input.now, run, events: input.events, openTasks: checklist.open });
  // What auto-memory kept from yesterday's conversations, with numbers to undo it.
  const memory = await readReport(input.workRoot);
  const remembered = memory && memory.day === yesterday ? reportText(memory, { compact: true }) : "";
  const text = [brief, input.extra, remembered].filter(Boolean).join("\n\n");
  const reports = run?.results.length
    ? `\n\n### Отчёты ночной смены\n\n${run.results
        .map(
          (result) =>
            `- [${result.status === "done" ? "x" : "!"}] [[${result.report.replace(/\.md$/, "")}|${result.task}]] — ${result.summary}`
        )
        .join("\n")}`
    : "";
  await input.vault.upsertDailySection(today, "Утренний бриф", `${text}${reports}`);
  await fs.mkdir(input.workRoot, { recursive: true });
  await fs.writeFile(marker(input.workRoot, today), new Date().toISOString(), "utf8");
  return text;
}
