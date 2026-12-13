import fs from "node:fs/promises";
import path from "node:path";
import type { NightRun, NightTaskResult } from "@zaru/shared";
import { runClaudeJson, type ClaudeRunOutput } from "../agents/claudeRun.js";
import type { JarvisVault } from "./jarvisVault.js";
import { dayKey, slugify } from "./jarvisVault.js";

export type { NightRun, NightTaskResult };

/**
 * The night shift: runs each pending task from Night Queue.md as its own
 * `claude -p` session on the user's subscription, in its own folder, with hard
 * limits on turns and time. Results land in Reports/ and in a run summary that
 * the morning brief reads.
 */

export interface NightLimits {
  maxTasks: number;
  maxTurns: number;
  taskTimeoutMs: number;
}

export interface NightShiftOptions {
  vault: JarvisVault;
  /** Scratch space for task folders, the lock and run summaries (outside the Vault). */
  workRoot: string;
  claudeBinary: string;
  model: string;
  limits: NightLimits;
  now?: () => Date;
  /** Injected in tests instead of the real CLI. */
  runTask?: (task: NightTaskInput) => Promise<NightTaskOutput>;
}

export interface NightTaskInput {
  task: string;
  workspace: string;
  claudeBinary: string;
  model: string;
  maxTurns: number;
  timeoutMs: number;
}

export type NightTaskOutput = ClaudeRunOutput;

export const NIGHT_PROMPT = [
  "You are running Zaru's night shift for the user while they sleep.",
  "Do the task autonomously. Do not ask questions: nobody will answer until morning; make reasonable assumptions and state them.",
  "Never publish, post, send messages or emails, buy anything or delete anything outside the current folder. Prepare drafts instead.",
  "Save any files you produce in the current working folder.",
  "Write in the language of the task.",
  "Finish with a report: the FIRST line is a one-sentence summary of the outcome;",
  "then the details; then a section 'Needs your decision' listing anything the user must approve or choose."
].join("\n");

const LOCK_STALE_MS = 6 * 60 * 60_000;
const COPYABLE = /\.(md|txt|csv|json|html|svg)$/i;
const MAX_COPY_BYTES = 2_000_000;

export async function runNightShift(options: NightShiftOptions): Promise<NightRun> {
  const now = options.now ?? (() => new Date());
  const day = dayKey(now());
  await fs.mkdir(options.workRoot, { recursive: true });
  const release = await acquireLock(path.join(options.workRoot, "night.lock"));
  const startedAt = now().toISOString();
  const results: NightTaskResult[] = [];
  try {
    const pending = await options.vault.pendingNightTasks();
    const tasks = pending.slice(0, options.limits.maxTasks);
    const usedSlugs = new Set<string>();
    for (const task of tasks) {
      let slug = slugify(task);
      for (let n = 2; usedSlugs.has(slug); n += 1) slug = `${slugify(task)}-${n}`;
      usedSlugs.add(slug);
      const workspace = path.join(options.workRoot, day, slug);
      await fs.mkdir(workspace, { recursive: true });
      const input: NightTaskInput = {
        task,
        workspace,
        claudeBinary: options.claudeBinary,
        model: options.model,
        maxTurns: options.limits.maxTurns,
        timeoutMs: options.limits.taskTimeoutMs
      };
      const taskStarted = now();
      const output = await (options.runTask ?? runDefaultNightTask)(input).catch(
        (error: unknown): NightTaskOutput => ({
          ok: false,
          text: "",
          error: error instanceof Error ? error.message : String(error),
          durationMs: Date.now() - taskStarted.getTime()
        })
      );
      const files = await collectFiles(options.vault, day, slug, workspace);
      const summary = output.ok
        ? firstLine(output.text) || "Done (no summary)."
        : `Failed: ${output.error ?? "unknown error"}`;
      const report = await options.vault.writeReport(
        day,
        slug,
        reportMarkdown({ task, output, summary, files, startedAt: taskStarted, model: options.model })
      );
      const reportLink = `[[${report.replace(/\.md$/, "")}|отчёт]]`;
      await options.vault.markNightTask(
        task,
        output.ok ? "done" : "failed",
        output.ok ? reportLink : `не вышло, см. ${reportLink}`
      );
      results.push({
        task,
        status: output.ok ? "done" : "failed",
        summary,
        report,
        ...(output.costUsd !== undefined ? { costUsd: output.costUsd } : {}),
        ...(output.turns !== undefined ? { turns: output.turns } : {}),
        durationMs: output.durationMs
      });
    }
    const run: NightRun = {
      day,
      startedAt,
      finishedAt: now().toISOString(),
      results,
      skipped: Math.max(0, pending.length - tasks.length),
      totalCostUsd: results.reduce((sum, result) => sum + (result.costUsd ?? 0), 0)
    };
    await fs.writeFile(
      path.join(options.workRoot, `run-${day}.json`),
      JSON.stringify(run, null, 2),
      "utf8"
    );
    return run;
  } finally {
    await release();
  }
}

/** Most recent run summary written on or after `sinceDay` (YYYY-MM-DD), if any. */
export async function latestNightRun(workRoot: string, sinceDay: string): Promise<NightRun | undefined> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(workRoot)).filter((file) => /^run-\d{4}-\d{2}-\d{2}\.json$/.test(file));
  } catch {
    return undefined;
  }
  const latest = files.sort().at(-1);
  if (!latest || latest.slice(4, 14) < sinceDay) return undefined;
  try {
    return JSON.parse(await fs.readFile(path.join(workRoot, latest), "utf8")) as NightRun;
  } catch {
    return undefined;
  }
}

/** Every night run from `sinceDay` on (for the weekly review), oldest first. */
export async function nightRunsSince(workRoot: string, sinceDay: string): Promise<NightRun[]> {
  let files: string[] = [];
  try {
    files = (await fs.readdir(workRoot)).filter((file) => /^run-\d{4}-\d{2}-\d{2}\.json$/.test(file));
  } catch {
    return [];
  }
  const runs: NightRun[] = [];
  for (const file of files.filter((name) => name.slice(4, 14) >= sinceDay).sort()) {
    try {
      runs.push(JSON.parse(await fs.readFile(path.join(workRoot, file), "utf8")) as NightRun);
    } catch {
      // A half-written summary is skipped.
    }
  }
  return runs;
}

export function buildClaudeNightArgs(model: string, maxTurns: number): string[] {
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    model,
    "--max-turns",
    String(maxTurns),
    "--append-system-prompt",
    NIGHT_PROMPT,
    // Edits are auto-accepted only inside the task folder; anything else would need a
    // prompt, which a headless run denies. Shell access is off entirely.
    "--permission-mode",
    "acceptEdits",
    "--disallowedTools",
    "Bash",
    "--allowedTools",
    "Read",
    "Glob",
    "Grep",
    "WebSearch",
    "WebFetch",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence"
  ];
}

export function runDefaultNightTask(input: NightTaskInput): Promise<NightTaskOutput> {
  return runClaudeJson({
    binary: input.claudeBinary,
    args: buildClaudeNightArgs(input.model, input.maxTurns),
    cwd: input.workspace,
    prompt: `Task for tonight:\n\n${input.task}`,
    timeoutMs: input.timeoutMs,
    maxTurns: input.maxTurns
  });
}

async function collectFiles(
  vault: JarvisVault,
  day: string,
  slug: string,
  workspace: string
): Promise<string[]> {
  const copied: string[] = [];
  let entries: string[] = [];
  try {
    entries = await fs.readdir(workspace);
  } catch {
    return copied;
  }
  for (const entry of entries.sort()) {
    if (entry.startsWith(".") || !COPYABLE.test(entry)) continue;
    const source = path.join(workspace, entry);
    const stat = await fs.stat(source);
    if (!stat.isFile() || stat.size > MAX_COPY_BYTES) continue;
    copied.push(await vault.copyIntoReports(day, slug, source));
  }
  return copied;
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").trim())
      .find(Boolean) ?? ""
  ).slice(0, 240);
}

function reportMarkdown(input: {
  task: string;
  output: NightTaskOutput;
  summary: string;
  files: string[];
  startedAt: Date;
  model: string;
}): string {
  const { output } = input;
  const frontmatter = [
    "---",
    "type: nightReport",
    `task: ${JSON.stringify(input.task)}`,
    `status: ${output.ok ? "done" : "failed"}`,
    `started_at: ${input.startedAt.toISOString()}`,
    `duration_s: ${Math.round(output.durationMs / 1000)}`,
    `model: ${input.model}`,
    ...(output.turns !== undefined ? [`turns: ${output.turns}`] : []),
    ...(output.costUsd !== undefined ? [`credit_usd: ${output.costUsd.toFixed(4)}`] : []),
    "---"
  ].join("\n");
  const files = input.files.length
    ? input.files.map((file) => `- [[${file}]]`).join("\n")
    : "- нет";
  return `${frontmatter}
# ${input.task}

## Итог

${input.summary}

## Отчёт

${output.text.trim() || output.error || "—"}

## Файлы

${files}
`;
}

async function acquireLock(file: string): Promise<() => Promise<void>> {
  try {
    const stat = await fs.stat(file);
    if (Date.now() - stat.mtimeMs < LOCK_STALE_MS) {
      throw new Error("A night shift is already running.");
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await fs.writeFile(file, `${process.pid} ${new Date().toISOString()}\n`, "utf8");
  return () => fs.rm(file, { force: true });
}

/** The night shift report for Telegram; undefined when nothing ran (no message for an empty queue). */
export function nightReportText(run: NightRun): string | undefined {
  if (!run.results.length) return undefined;
  const done = run.results.filter((result) => result.status === "done").length;
  const lines = run.results.map(
    (result) => `${result.status === "done" ? "✓" : "✗"} ${result.task}: ${result.summary}`
  );
  return `🌙 Ночная смена: ${done}/${run.results.length} готово${run.skipped ? `, ${run.skipped} осталось` : ""}.\n${lines.join("\n")}`;
}
