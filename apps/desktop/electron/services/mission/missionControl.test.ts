// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { AgentRunRecord, CodexTask, ComputerActionPlan } from "@zaru/shared";
import { ContentVault } from "../content/contentVault.js";
import { collectApprovals, mergeAgentBranch, nightSummary, removeWorktree } from "./missionControl.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-mission-")));
  roots.push(root);
  return root;
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, "-c", "user.email=t@t", "-c", "user.name=t", ...args], { encoding: "utf8" });

const run = (over: Partial<AgentRunRecord>): AgentRunRecord => ({
  id: "run-1",
  slug: "builder",
  agentName: "Builder",
  task: "add a helper",
  status: "done",
  summary: "ok",
  startedAt: "2026-12-04T10:00:00.000Z",
  ...over
});

describe("collectApprovals", () => {
  it("lists only what still waits for a decision, newest first", () => {
    const items = collectApprovals({
      drafts: [
        { path: "Content/Review/2026-12-01 a", title: "a", status: "review", format: "carousel", date: "2026-12-01" },
        { path: "Content/Review/2026-11-30 b", title: "b", status: "approved", date: "2026-11-30" }
      ],
      runs: [
        run({ id: "merge-me", branch: "zaru/builder/x", repo: "/r", review: "APPROVE\nfine", finishedAt: "2026-12-04T11:00:00.000Z" }),
        run({ id: "decided", branch: "zaru/builder/y", repo: "/r", decision: "approved" }),
        run({ id: "research", status: "done" }),
        run({ id: "still-running", status: "running", branch: "zaru/builder/z", repo: "/r" })
      ],
      codexTasks: [
        { id: "c1", workspace: "/r", prompt: "refactor", phase: "waitingForApproval", plan: "1. do it", startedAt: "2026-12-03T09:00:00.000Z" },
        { id: "c2", workspace: "/r", prompt: "done", phase: "completed", startedAt: "2026-12-03T09:00:00.000Z" }
      ] as CodexTask[],
      computerPlans: [
        { id: "p1", goal: "open notes", status: "draft", actions: [{ type: "openApp", appName: "Notes", label: "Open Notes" }], requiresScreenShare: false, createdAt: "2026-12-02T09:00:00.000Z" }
      ] as ComputerActionPlan[]
    });
    expect(items.map((item) => `${item.kind}:${item.id}`)).toEqual([
      "agentBranch:merge-me",
      "codexTask:c1",
      "computerPlan:p1",
      "draft:Content/Review/2026-12-01 a"
    ]);
    expect(items[0]!.detail).toContain("review: APPROVE");
    expect(items[0]!.approveLabel).toBe("Merge");
  });

  it("summarises the last night run", () => {
    const summary = nightSummary({
      queue: [{ text: "x", status: "pending" }],
      scheduled: false,
      hour: 2,
      running: false,
      lastRun: {
        day: "2026-12-03",
        startedAt: "",
        finishedAt: "",
        skipped: 0,
        totalCostUsd: 0.4,
        results: [
          { task: "a", status: "done", summary: "", report: "", durationMs: 1 },
          { task: "b", status: "failed", summary: "", report: "", durationMs: 1 }
        ]
      }
    });
    expect(summary.lastRun).toEqual({ day: "2026-12-03", done: 1, failed: 1, totalCostUsd: 0.4 });
  });
});

describe("draft decisions", () => {
  it("reads and writes the status in post.md", async () => {
    const root = await tempDir();
    const vault = new ContentVault(root);
    await vault.ensureSetup();
    const folder = await vault.reviewFolder("my carousel", new Date("2026-12-04T10:00:00Z"));
    await fs.writeFile(
      path.join(folder.abs, "post.md"),
      "---\ntype: contentDraft\nformat: carousel\nstatus: review\n---\n# my carousel\n\ntext\n",
      "utf8"
    );
    expect(await vault.reviewDrafts()).toEqual([
      { path: folder.rel, title: "my carousel", status: "review", format: "carousel", date: "2026-12-04" }
    ]);
    await vault.setDraftStatus(folder.rel, "approved", new Date("2026-12-05T08:00:00Z"));
    const post = await fs.readFile(path.join(folder.abs, "post.md"), "utf8");
    expect(post).toContain("status: approved");
    expect(post).toContain("decided: 2026-12-05");
    expect(post).toContain("# my carousel");
    await expect(vault.setDraftStatus("Content/Review/../../etc", "approved")).rejects.toThrow();
  });
});

describe("agent branches", () => {
  async function repoWithAgentBranch() {
    const repo = await tempDir();
    git(repo, "init", "-q", "-b", "main");
    await fs.writeFile(path.join(repo, "a.txt"), "one\n");
    git(repo, "add", ".");
    git(repo, "commit", "-qm", "init");
    const worktree = path.join(await tempDir(), "wt");
    git(repo, "worktree", "add", "-q", "-b", "zaru/builder/run-1", worktree, "HEAD");
    await fs.writeFile(path.join(worktree, "b.txt"), "agent work\n");
    git(worktree, "add", ".");
    git(worktree, "commit", "-qm", "agent");
    return { repo, worktree };
  }

  it("merges a reviewed branch and drops its worktree", async () => {
    const { repo, worktree } = await repoWithAgentBranch();
    const target = await mergeAgentBranch(run({ repo, worktree, branch: "zaru/builder/run-1" }));
    expect(target).toBe("main");
    expect(await fs.readFile(path.join(repo, "b.txt"), "utf8")).toBe("agent work\n");
    await expect(fs.stat(worktree)).rejects.toThrow();
  });

  it("refuses to merge into uncommitted changes", async () => {
    const { repo, worktree } = await repoWithAgentBranch();
    await fs.writeFile(path.join(repo, "a.txt"), "edited\n");
    await expect(mergeAgentBranch(run({ repo, worktree, branch: "zaru/builder/run-1" }))).rejects.toThrow(
      /uncommitted/
    );
    expect(await fs.readFile(path.join(repo, "a.txt"), "utf8")).toBe("edited\n");
  });

  it("discarding keeps the branch but removes the worktree", async () => {
    const { repo, worktree } = await repoWithAgentBranch();
    await removeWorktree(run({ repo, worktree, branch: "zaru/builder/run-1" }));
    await expect(fs.stat(worktree)).rejects.toThrow();
    expect(git(repo, "branch", "--list", "zaru/builder/run-1")).toContain("zaru/builder/run-1");
  });
});
