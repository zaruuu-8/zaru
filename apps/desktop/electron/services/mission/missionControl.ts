import { execFile } from "node:child_process";
import type {
  AgentRunRecord,
  ApprovalItem,
  CodexTask,
  ComputerActionPlan,
  ContentDraftInfo,
  NightStatus
} from "@zaru/shared";

/**
 * Mission Control: one list of everything that waits for the user's yes/no.
 * Nothing here publishes, sends or executes on its own — a decision only marks a
 * draft, merges a reviewed branch locally, or hands an existing plan to its owner.
 */
export function collectApprovals(input: {
  drafts: ContentDraftInfo[];
  runs: AgentRunRecord[];
  codexTasks: CodexTask[];
  computerPlans: ComputerActionPlan[];
}): ApprovalItem[] {
  const items: ApprovalItem[] = [];
  for (const draft of input.drafts) {
    if (draft.status !== "review") continue;
    items.push({
      id: draft.path,
      kind: "draft",
      title: draft.title,
      detail: `${draft.format ?? "draft"} · ready to publish yourself`,
      ...(draft.date ? { createdAt: draft.date } : {}),
      approveLabel: "Ready to post",
      rejectLabel: "Reject"
    });
  }
  for (const run of input.runs) {
    if (run.status !== "done" || !run.branch || !run.repo || run.decision) continue;
    const verdict = run.review?.split("\n")[0]?.trim();
    items.push({
      id: run.id,
      kind: "agentBranch",
      title: `${run.agentName}: ${run.task}`,
      detail: [verdict ? `review: ${verdict}` : "", run.diffStat?.split("\n").pop()?.trim() ?? ""]
        .filter(Boolean)
        .join(" · "),
      ...(run.finishedAt ? { createdAt: run.finishedAt } : {}),
      approveLabel: "Merge",
      rejectLabel: "Discard"
    });
  }
  for (const task of input.codexTasks) {
    if (task.phase !== "waitingForApproval") continue;
    items.push({
      id: task.id,
      kind: "codexTask",
      title: `Codex: ${task.prompt.slice(0, 90)}`,
      detail: (task.plan ?? "Plan ready for review").split("\n")[0]!.slice(0, 140),
      createdAt: task.startedAt,
      approveLabel: "Implement",
      rejectLabel: "Cancel"
    });
  }
  for (const plan of input.computerPlans) {
    if (plan.status !== "draft" && plan.status !== "waitingForPermission") continue;
    items.push({
      id: plan.id,
      kind: "computerPlan",
      title: `Computer: ${plan.goal}`,
      detail: plan.actions.map((action) => action.label).join(" → ").slice(0, 160),
      createdAt: plan.createdAt,
      approveLabel: "Run",
      rejectLabel: "Cancel"
    });
  }
  return items.sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
}

export function nightSummary(status: NightStatus) {
  const run = status.lastRun;
  return {
    queue: status.queue,
    running: status.running,
    scheduled: status.scheduled,
    hour: status.hour,
    ...(run
      ? {
          lastRun: {
            day: run.day,
            done: run.results.filter((result) => result.status === "done").length,
            failed: run.results.filter((result) => result.status === "failed").length,
            totalCostUsd: run.totalCostUsd
          }
        }
      : {})
  };
}

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("git", ["-C", cwd, ...args], { timeout: 60_000 }, (error, stdout, stderr) =>
      error ? reject(new Error((stderr || error.message).trim())) : resolve(stdout)
    )
  );
}

/**
 * Merges a code agent's reviewed branch into the project's current branch.
 * Refuses on uncommitted changes, and aborts cleanly on a conflict.
 */
export async function mergeAgentBranch(run: AgentRunRecord): Promise<string> {
  if (!run.repo || !run.branch) throw new Error("This run has no branch to merge.");
  const dirty = (await git(run.repo, ["status", "--porcelain", "--untracked-files=no"])).trim();
  if (dirty) throw new Error("The project has uncommitted changes; commit or stash them, then merge.");
  const target = (await git(run.repo, ["rev-parse", "--abbrev-ref", "HEAD"])).trim();
  try {
    await git(run.repo, ["merge", "--no-ff", "--no-edit", run.branch]);
  } catch (error) {
    await git(run.repo, ["merge", "--abort"]).catch(() => undefined);
    throw new Error(`Merge conflict, nothing changed: ${error instanceof Error ? error.message : String(error)}`);
  }
  await removeWorktree(run);
  return target;
}

/** Drops the scratch worktree; the branch stays, so a discarded run can still be inspected. */
export async function removeWorktree(run: AgentRunRecord): Promise<void> {
  if (!run.repo || !run.worktree) return;
  await git(run.repo, ["worktree", "remove", "--force", run.worktree]).catch(() => undefined);
}
