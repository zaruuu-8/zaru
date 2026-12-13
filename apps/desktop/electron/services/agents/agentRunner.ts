import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import type { AgentRunRecord } from "@zaru/shared";
import { dayKey, slugify } from "../jarvis/jarvisVault.js";
import { REVIEW_SKILLS, toolRisk, type AgentDefinition } from "./agentDefinition.js";
import type { AgentRegistry } from "./agentRegistry.js";
import { runClaudeJson, type ClaudeRunOutput } from "./claudeRun.js";
import type { EngineHub } from "../engines/hub.js";
import { classifyTask } from "../engines/router.js";
import type { ModelSpec } from "../engines/types.js";

const AGENT_BASE_PROMPT = [
  "You are an agent in Zaru, the user's personal assistant system. Work autonomously on the task;",
  "nobody answers questions during the run, so make reasonable assumptions and state them.",
  "Never publish, post, send messages or emails, buy anything, push code or delete anything outside your working folder.",
  "Write in the language of the task.",
  "Finish with a report: the FIRST line is a one-sentence summary of the outcome; then the details;",
  "then '## Нужно ваше решение' if the user must approve or choose something;",
  "then optionally '## Заметки на будущее' with up to 3 short bullets worth remembering for future runs."
].join("\n");

const COPYABLE = /\.(md|txt|csv|json|html|svg)$/i;
const MAX_COPY_BYTES = 2_000_000;

export interface AgentRunOptions {
  agent: AgentDefinition;
  task: string;
  registry: AgentRegistry;
  /** <userData>/agents: scratch folders and git worktrees live here, outside the Vault. */
  workRoot: string;
  claudeBinary: string;
  /** Projects the user approved for code agents (Settings → Codex roots). */
  approvedRoots: string[];
  now?: () => Date;
  /** Injected in tests instead of the real CLI. */
  runClaude?: typeof runClaudeJson;
  /** Lets code agents hand writing to Codex/Cursor and reviewing to another model. */
  hub?: EngineHub;
}

const REVIEW_PROMPT = [
  "You review a code change another AI just made for the user. Be a strict, practical senior reviewer.",
  "Look only for real problems: bugs, broken behaviour, missing pieces the task asked for, security or data-loss risks.",
  "Ignore style nits. You may read files in the repository to check context.",
  "Reply with the FIRST line exactly 'APPROVE' or 'CHANGES: <the most important problem in one line>'.",
  "Then list each concrete issue with file and line and what to change. Write in the language of the task."
].join("\n");

function reviewPrompt(task: string, diff: string): string {
  return `${REVIEW_PROMPT}\n\nTask the change was meant to do:\n${task}\n\nDiff:\n\`\`\`diff\n${diff}\n\`\`\``;
}

/** The model that writes code for this agent: its own setting, else the Routing.md code chain. */
async function pickWriter(
  agent: AgentDefinition,
  task: string,
  hub: EngineHub
): Promise<ModelSpec | undefined> {
  const ready = await hub.readyEngines();
  if (agent.writer && agent.writer !== "auto") {
    const { catalog } = await hub.routing();
    const chosen = catalog.find((model) => model.id === agent.writer);
    if (chosen && ready.has(chosen.engine)) return chosen;
  }
  const classification = classifyTask(task);
  const decision = await hub.route({
    kind: "code",
    complexity: classification.complexity === 3 ? 3 : 2,
    reason: "code agent writer"
  });
  return decision?.model;
}

export function buildAgentArgs(
  agent: AgentDefinition,
  systemPrompt: string,
  withSkills = false
): string[] {
  const builtIn = new Set<string>();
  const preApproved: string[] = [];
  if (withSkills) {
    builtIn.add("Skill");
    builtIn.add("Read");
    preApproved.push("Skill", "Read");
  }
  for (const tool of agent.tools) {
    const risk = toolRisk(tool);
    if (risk === "safe") {
      builtIn.add(tool);
      preApproved.push(tool);
    } else if (risk === "monitor") {
      builtIn.add(tool);
    } else if (risk === "ask") {
      builtIn.add("Bash");
      preApproved.push(tool);
    }
  }
  const edits = builtIn.has("Edit") || builtIn.has("Write");
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    agent.model,
    "--max-turns",
    String(agent.maxTurns),
    "--append-system-prompt",
    systemPrompt,
    // Only the granted built-in tools exist in the session at all.
    "--tools",
    ...(builtIn.size ? [...builtIn] : [""]),
    ...(preApproved.length ? ["--allowedTools", ...preApproved] : []),
    // Shell: only the allowlisted patterns are pre-approved; anything else would need
    // a prompt, which a headless run denies.
    ...(builtIn.has("Bash") ? [] : ["--disallowedTools", "Bash"]),
    // Edits are auto-accepted inside the working folder only.
    "--permission-mode",
    edits ? "acceptEdits" : "default",
    "--strict-mcp-config",
    // Skills copied into the working folder load only with the project setting source.
    "--setting-sources",
    withSkills ? "project" : "",
    "--no-session-persistence"
  ];
}

export function agentSystemPrompt(agent: AgentDefinition, memory: string): string {
  return [
    AGENT_BASE_PROMPT,
    `## Your role: ${agent.name}`,
    agent.instructions,
    memory.trim() ? `## What you learned in earlier runs\n\n${memory.trim()}` : ""
  ]
    .filter(Boolean)
    .join("\n\n");
}

export function extractLessons(text: string): string[] {
  const match = text.match(/^#{1,4}\s*(?:Заметки на будущее|Lessons)[^\n]*\n([\s\S]*?)(?=^#{1,4}\s|$(?![\s\S]))/im);
  if (!match) return [];
  return match[1]!
    .split("\n")
    .map((line) => line.replace(/^\s*[-*\d.)]+\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 3);
}

export async function runAgent(options: AgentRunOptions): Promise<AgentRunRecord> {
  const { agent, task, registry } = options;
  const now = options.now ?? (() => new Date());
  const started = now();
  const day = dayKey(started);
  const runId = `${day}-${started.toTimeString().slice(0, 8).replaceAll(":", "")}-${slugify(task, 30)}`;
  const record: AgentRunRecord = {
    id: runId,
    slug: agent.slug,
    agentName: agent.name,
    task,
    status: "running",
    summary: "",
    startedAt: started.toISOString()
  };
  if (!agent.enabled) throw new Error(`${agent.name} is disabled in its AGENT.md.`);

  let cwd: string;
  let code:
    | { repo: string; worktree: string; branch: string; dirty: boolean; base: string }
    | undefined;
  if (agent.kind === "code") {
    code = await prepareWorktree(agent, options.approvedRoots, options.workRoot, runId);
    cwd = code.worktree;
    record.branch = code.branch;
    record.repo = code.repo;
    record.worktree = code.worktree;
  } else {
    cwd = path.join(options.workRoot, agent.slug, "runs", runId);
    await fs.mkdir(cwd, { recursive: true });
  }

  const memory = await registry.readMemory(agent.slug);
  const systemPrompt = agentSystemPrompt(agent, memory);
  // The agent's skills travel into its folder (Claude: .claude/skills, Codex: .agents/skills).
  const library = options.hub?.skillLibrary;
  const skillInstall = library ? await library.install(agent.skills, cwd) : { installed: [], missing: agent.skills };
  if (skillInstall.installed.length) record.skills = skillInstall.installed;
  const runWithClaude = (model: string, prompt: string) =>
    (options.runClaude ?? runClaudeJson)({
      binary: options.claudeBinary,
      args: buildAgentArgs({ ...agent, model }, systemPrompt, skillInstall.installed.length > 0),
      cwd,
      prompt,
      timeoutMs: agent.timeoutMin * 60_000,
      maxTurns: agent.maxTurns
    });

  // Who writes: Claude with the agent's own tool policy, or another engine via the hub.
  const writer = code && options.hub ? await pickWriter(agent, task, options.hub) : undefined;
  const write = async (prompt: string): Promise<ClaudeRunOutput> => {
    if (!writer || writer.engine === "claude") return runWithClaude(writer?.model ?? agent.model, prompt);
    const result = await options.hub!.run(
      { kind: "code", complexity: 2, reason: "agent writer" },
      { prompt, systemPrompt, cwd, access: "write", timeoutMs: agent.timeoutMin * 60_000 },
      writer.id
    );
    return { ...result, durationMs: result.durationMs };
  };
  if (writer) record.writer = writer.label;

  let output: ClaudeRunOutput = await write(`Task:\n\n${task}`);

  const files: string[] = [];
  if (code) {
    record.diffStat = await commitWorktree(code.worktree, agent, task);
    // Second pair of eyes: a different model reviews the diff; one fix round if it asks.
    const reviewerId = agent.reviewer ?? "none";
    if (options.hub && output.ok && reviewerId !== "none" && record.diffStat !== "no changes") {
      const diff = (await git(code.worktree, ["diff", "HEAD~1", "HEAD"])).slice(0, 60_000);
      const review = await options.hub.run(
        { kind: "review", complexity: 2, reason: "agent review" },
        {
          prompt: reviewPrompt(task, diff),
          cwd,
          access: "read",
          skills: REVIEW_SKILLS,
          timeoutMs: 10 * 60_000,
          maxTurns: 15
        },
        reviewerId
      );
      if (review.ok) {
        record.reviewer = review.model.label;
        record.review = firstLine(review.text);
        if (/^changes/i.test(record.review)) {
          const fix = await write(
            `Task:\n\n${task}\n\nA reviewer checked your change and asked for fixes. Address them:\n\n${review.text}`
          );
          if (fix.ok) {
            const fixStat = await commitWorktree(code.worktree, agent, `address review: ${task}`);
            if (fixStat !== "no changes") record.review += " → fixed in a follow-up commit";
            const cost = (output.costUsd ?? 0) + (fix.costUsd ?? 0) + (review.costUsd ?? 0);
            output = {
              ok: true,
              text: `${output.text}\n\n## Ревью (${review.model.label})\n\n${review.text}\n\n## Доработка после ревью\n\n${fix.text}`,
              durationMs: output.durationMs + fix.durationMs + review.durationMs,
              ...(cost ? { costUsd: cost } : {})
            };
          }
        } else {
          output = {
            ...output,
            text: `${output.text}\n\n## Ревью (${review.model.label})\n\n${review.text}`
          };
        }
        record.diffStat = (await git(code.worktree, ["diff", "--stat", `${code.base}`, "HEAD"])).trim();
      }
    }
  } else {
    for (const entry of (await fs.readdir(cwd)).sort()) {
      const source = path.join(cwd, entry);
      const stat = await fs.stat(source);
      if (entry.startsWith(".") || !COPYABLE.test(entry) || !stat.isFile() || stat.size > MAX_COPY_BYTES)
        continue;
      files.push(await registry.copyOutput(agent.slug, runId, source));
    }
  }
  await registry.appendMemory(agent.slug, day, output.ok ? extractLessons(output.text) : []);

  record.status = output.ok ? "done" : "failed";
  record.summary = output.ok
    ? firstLine(output.text) || "Done (no summary)."
    : `Failed: ${output.error ?? "unknown error"}`;
  if (output.costUsd !== undefined) record.costUsd = output.costUsd;
  if (output.turns !== undefined) record.turns = output.turns;
  record.finishedAt = now().toISOString();
  record.report = await registry.writeRun(
    agent.slug,
    runId,
    runReport({ agent, task, output, record, files, repo: code?.repo, dirty: code?.dirty ?? false })
  );
  return record;
}

async function prepareWorktree(
  agent: AgentDefinition,
  approvedRoots: string[],
  workRoot: string,
  runId: string
): Promise<{ repo: string; worktree: string; branch: string; dirty: boolean; base: string }> {
  if (!agent.workspace) {
    throw new Error(`${agent.name} needs a project: set "workspace" in its AGENT.md.`);
  }
  const workspace = await fs.realpath(agent.workspace);
  const approved = await Promise.all(
    approvedRoots.map((root) => fs.realpath(root).catch(() => undefined))
  );
  if (!approved.some((root) => root && (workspace === root || workspace.startsWith(root + path.sep)))) {
    throw new Error(
      `${workspace} is not an approved project. Add it under Operations → Codex roots first.`
    );
  }
  const repo = (await git(workspace, ["rev-parse", "--show-toplevel"])).trim();
  const dirty = (await git(repo, ["status", "--porcelain"])).trim() !== "";
  const branch = `zaru/${agent.slug}/${runId}`;
  const worktree = path.join(workRoot, agent.slug, "worktrees", runId);
  await fs.mkdir(path.dirname(worktree), { recursive: true });
  await git(repo, ["worktree", "add", "-b", branch, worktree, "HEAD"]);
  await linkDependencies(repo, worktree);
  const base = (await git(worktree, ["rev-parse", "HEAD"])).trim();
  return { repo, worktree, branch, dirty, base };
}

/**
 * A fresh worktree has no installed dependencies; link the project's node_modules
 * folders (root and workspace packages) so typecheck and tests can run.
 */
async function linkDependencies(repo: string, worktree: string, depth = 0, relative = ""): Promise<void> {
  if (depth > 3) return;
  let entries: Dirent[] = [];
  try {
    entries = await fs.readdir(path.join(repo, relative), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name === ".git" || entry.name.startsWith(".")) continue;
    const child = path.join(relative, entry.name);
    if (entry.name === "node_modules") {
      const target = path.join(worktree, child);
      const parentExists = await fs.stat(path.dirname(target)).then(() => true).catch(() => false);
      if (parentExists) await fs.symlink(path.join(repo, child), target).catch(() => undefined);
      continue;
    }
    if (["dist", "release", "build", "coverage"].includes(entry.name)) continue;
    await linkDependencies(repo, worktree, depth + 1, child);
  }
}

async function commitWorktree(worktree: string, agent: AgentDefinition, task: string): Promise<string> {
  // node_modules links are not part of the change.
  const status = (await git(worktree, ["status", "--porcelain"]))
    .split("\n")
    .filter((line) => line.trim() && !/node_modules\/?$/.test(line));
  if (!status.length) return "no changes";
  await git(worktree, ["add", "-A", "--", ".", ":(exclude)**/node_modules", ":(exclude)node_modules"]);
  await git(worktree, [
    "-c",
    `user.name=Zaru ${agent.name}`,
    "-c",
    "user.email=zaru-agent@localhost",
    "commit",
    "--no-verify",
    "-m",
    `zaru(${agent.slug}): ${task.slice(0, 72)}`
  ]);
  return (await git(worktree, ["show", "--stat", "--format=", "HEAD"])).trim();
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile("git", args, { cwd, maxBuffer: 4_000_000 }, (error, stdout, stderr) =>
      error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout)
    );
  });
}

function firstLine(text: string): string {
  return (
    text
      .split("\n")
      .map((line) => line.replace(/^[#>*\-\s]+/, "").replace(/\*\*/g, "").trim())
      .find(Boolean) ?? ""
  ).slice(0, 240);
}

function runReport(input: {
  agent: AgentDefinition;
  task: string;
  output: ClaudeRunOutput;
  record: AgentRunRecord;
  files: string[];
  repo: string | undefined;
  dirty: boolean;
}): string {
  const { record, output } = input;
  const review =
    record.branch && input.repo
      ? `## Ветка на ревью

${input.dirty ? "> ⚠️ В проекте были незакоммиченные изменения: агент работал от последнего коммита и их не видел.\n\n" : ""}\`${record.branch}\`

\`\`\`
${record.diffStat ?? ""}
\`\`\`

Посмотреть: \`git -C "${input.repo}" diff HEAD...${record.branch}\`
Принять: \`git -C "${input.repo}" merge ${record.branch}\`
`
      : "";
  return `---
type: agentRun
agent: ${input.agent.slug}
task: ${JSON.stringify(input.task)}
status: ${record.status}
started_at: ${record.startedAt}
duration_s: ${Math.round(output.durationMs / 1000)}
model: ${input.agent.model}
${record.turns !== undefined ? `turns: ${record.turns}\n` : ""}${record.costUsd !== undefined ? `credit_usd: ${record.costUsd.toFixed(4)}\n` : ""}${record.branch ? `branch: ${record.branch}\n` : ""}${record.writer ? `writer: ${JSON.stringify(record.writer)}\n` : ""}${record.reviewer ? `reviewer: ${JSON.stringify(record.reviewer)}\n` : ""}---
# ${input.agent.name}: ${input.task}

## Итог

${record.summary}
${record.writer ? `\nКод писал: ${record.writer}.` : ""}${record.reviewer ? ` Ревью: ${record.reviewer} — ${record.review ?? ""}` : ""}

${review}
## Отчёт

${output.text.trim() || output.error || "—"}

## Файлы

${input.files.length ? input.files.map((file) => `- [[${file}]]`).join("\n") : "- нет"}
`;
}
