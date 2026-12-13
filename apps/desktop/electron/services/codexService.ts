import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { createId, nowIso, ZaruError, type CodexTask } from "@zaru/shared";

import { resolveCodexBinary } from "./engines/codexEngine.js";

// The ChatGPT app moved Codex to Resources/codex-cli/bin/codex; resolve it instead of hard-coding.
const defaultCodexBinary =
  resolveCodexBinary() ?? "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex";

export interface CodexRuntimeEvent {
  taskId: string;
  eventType: string;
  summary: string;
}

export class CodexService {
  private readonly tasks = new Map<string, CodexTask>();
  private readonly processes = new Map<string, ChildProcess>();
  private eventListener: ((event: CodexRuntimeEvent) => void) | undefined;

  constructor(private readonly binaryPath = defaultCodexBinary) {}

  setEventListener(listener: (event: CodexRuntimeEvent) => void): void {
    this.eventListener = listener;
  }

  list(): CodexTask[] {
    return [...this.tasks.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async create(workspace: string, prompt: string, approvedRoots: string[]): Promise<CodexTask> {
    const resolved = assertApprovedWorkspace(workspace, approvedRoots);
    const task: CodexTask = {
      id: createId("codex"),
      workspace: resolved,
      prompt,
      phase: "planning",
      startedAt: nowIso()
    };
    this.tasks.set(task.id, task);
    try {
      task.plan = await this.run(task.id, resolved, prompt, "read-only");
      task.phase = "waitingForApproval";
      return task;
    } catch (error) {
      task.phase = "failed";
      task.output = error instanceof Error ? error.message : "Codex planning failed.";
      task.completedAt = nowIso();
      throw error;
    }
  }

  async approve(taskId: string, approved: boolean): Promise<CodexTask> {
    const task = this.requireTask(taskId);
    if (!approved) {
      task.phase = "cancelled";
      task.completedAt = nowIso();
      return task;
    }
    if (task.phase !== "waitingForApproval" || !task.plan) {
      throw new ZaruError("TOOL_VALIDATION_FAILED", "Codex task is not waiting for approval.");
    }
    task.phase = "implementing";
    const implementationPrompt = [
      "Implement the approved plan below. Stay inside the selected workspace, preserve unrelated user changes, run relevant tests, and report files changed.",
      "",
      `Original request: ${task.prompt}`,
      "",
      `Approved plan:\n${task.plan}`
    ].join("\n");
    try {
      task.output = await this.run(
        task.id,
        task.workspace,
        implementationPrompt,
        "workspace-write"
      );
      task.phase = "completed";
      task.completedAt = nowIso();
      return task;
    } catch (error) {
      task.phase = "failed";
      task.output = error instanceof Error ? error.message : "Codex implementation failed.";
      task.completedAt = nowIso();
      throw error;
    }
  }

  cancel(taskId: string): CodexTask {
    const task = this.requireTask(taskId);
    this.processes.get(taskId)?.kill("SIGTERM");
    task.phase = "cancelled";
    task.completedAt = nowIso();
    return task;
  }

  private requireTask(taskId: string): CodexTask {
    const task = this.tasks.get(taskId);
    if (!task) throw new ZaruError("TOOL_VALIDATION_FAILED", "Codex task was not found.");
    return task;
  }

  private run(
    taskId: string,
    workspace: string,
    prompt: string,
    sandbox: "read-only" | "workspace-write"
  ): Promise<string> {
    const args = ["exec", "--json", "--color", "never", "--skip-git-repo-check"];
    if (sandbox === "read-only") args.push("--sandbox", "read-only");
    else args.push("--approve-for-me");
    args.push("-C", workspace, prompt);
    return new Promise((resolve, reject) => {
      const child = spawn(this.binaryPath, args, {
        cwd: workspace,
        stdio: ["ignore", "pipe", "pipe"]
      });
      this.processes.set(taskId, child);
      let pending = "";
      let stderr = "";
      const messages: string[] = [];
      child.stdout.on("data", (chunk: Buffer) => {
        pending += chunk.toString("utf8");
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          const event = parseCodexEvent(line);
          if (event)
            this.eventListener?.({
              taskId,
              eventType: event.eventType,
              summary: event.summary
            });
          const text = extractCodexText(line);
          if (text) messages.push(text);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.on("error", reject);
      child.on("exit", (code, signal) => {
        this.processes.delete(taskId);
        const trailing = extractCodexText(pending);
        if (trailing) messages.push(trailing);
        if (signal === "SIGTERM")
          return reject(new ZaruError("TOOL_EXECUTION_FAILED", "Codex task was cancelled."));
        if (code !== 0)
          return reject(
            new ZaruError(
              "TOOL_EXECUTION_FAILED",
              redactCodexOutput(stderr) || `Codex exited with ${code}.`
            )
          );
        resolve(messages.join("\n").trim() || "Codex completed without a text summary.");
      });
    });
  }
}

function parseCodexEvent(line: string): { eventType: string; summary: string } | undefined {
  if (!line.trim()) return undefined;
  try {
    const event = JSON.parse(line) as Record<string, unknown>;
    const eventType = stringValue(event.type) ?? "codex.event";
    const item = isRecord(event.item) ? event.item : undefined;
    const itemType = stringValue(item?.type);
    const detail =
      stringValue(item?.text) ??
      stringValue(item?.command) ??
      stringValue(event.message) ??
      stringValue(event.output_text);
    const summary = [eventType, itemType, detail].filter(Boolean).join(" · ");
    return {
      eventType,
      summary: redactCodexOutput(summary).slice(0, 800)
    };
  } catch {
    return undefined;
  }
}

function assertApprovedWorkspace(workspace: string, approvedRoots: string[]): string {
  const resolved = path.resolve(workspace);
  const approved = approvedRoots.some((root) => {
    const relative = path.relative(path.resolve(root), resolved);
    return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
  });
  if (!approved)
    throw new ZaruError("PERMISSION_DENIED", "Select and approve this Codex workspace first.");
  return resolved;
}

function extractCodexText(line: string): string | undefined {
  if (!line.trim()) return undefined;
  try {
    const event = JSON.parse(line) as Record<string, unknown>;
    const item = isRecord(event.item) ? event.item : undefined;
    const message =
      stringValue(item?.text) ?? stringValue(event.message) ?? stringValue(event.output_text);
    return message ? redactCodexOutput(message) : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function redactCodexOutput(value: string): string {
  return value.replace(
    /(sk-[A-Za-z0-9_-]{12,}|(?:api[_-]?key|token|password)\s*[:=]\s*\S+)/gi,
    "[redacted]"
  );
}
