import { execFile } from "node:child_process";
import fs from "node:fs";
import { runClaudeJson } from "../agents/claudeRun.js";
import { claudeEnv, resolveClaudeBinary } from "../providers/claudeCodeProvider.js";
import type { EngineAdapter, EngineJob, EngineResult, EngineStatus } from "./types.js";

const READ_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"];

export function claudeJobArgs(job: EngineJob): string[] {
  const withSkills = Boolean(job.skills?.length);
  const base =
    job.access === "none" ? [] : job.access === "read" ? READ_TOOLS : [...READ_TOOLS, "Edit", "Write"];
  // Skills need the Skill tool (and Read for their reference files).
  const tools = withSkills ? [...new Set([...base, "Skill", "Read"])] : base.length ? base : [""];
  const preApproved = withSkills ? [...new Set([...base.filter((tool) => READ_TOOLS.includes(tool)), "Skill", "Read"])] : base.filter((tool) => READ_TOOLS.includes(tool));
  return [
    "-p",
    "--output-format",
    "json",
    "--model",
    job.model,
    "--max-turns",
    String(job.maxTurns ?? (job.access === "none" ? 1 : 30)),
    ...(job.systemPrompt ? ["--append-system-prompt", job.systemPrompt] : []),
    "--tools",
    ...tools,
    ...(preApproved.length ? ["--allowedTools", ...preApproved] : []),
    "--disallowedTools",
    "Bash",
    "--permission-mode",
    job.access === "write" ? "acceptEdits" : "default",
    "--strict-mcp-config",
    // Project skills (copied into cwd) load only with the project setting source.
    "--setting-sources",
    withSkills ? "project" : "",
    "--no-session-persistence"
  ];
}

/** Claude Code CLI on the Claude subscription (Agent SDK credit). The brain of Zaru. */
export class ClaudeEngine implements EngineAdapter {
  id = "claude" as const;
  label = "Claude Code";

  async detect(): Promise<EngineStatus> {
    const binary = resolveClaudeBinary();
    if (!binary) {
      return {
        id: this.id,
        label: this.label,
        installed: false,
        signedIn: false,
        detail: "Claude Code CLI not found.",
        setupHint: "curl -fsSL https://claude.ai/install.sh | bash, then `claude` and /login"
      };
    }
    const auth = await new Promise<{ loggedIn?: boolean; subscriptionType?: string }>((resolve) =>
      execFile(binary, ["auth", "status", "--json"], { env: claudeEnv(), timeout: 8_000 }, (_e, out) => {
        try {
          resolve(JSON.parse(out) as { loggedIn?: boolean; subscriptionType?: string });
        } catch {
          resolve({});
        }
      })
    );
    return {
      id: this.id,
      label: this.label,
      installed: true,
      signedIn: Boolean(auth.loggedIn),
      binary,
      detail: auth.loggedIn
        ? `Signed in${auth.subscriptionType ? ` (${auth.subscriptionType})` : ""}.`
        : "Not signed in.",
      ...(auth.loggedIn ? {} : { setupHint: "Run `claude` and use /login" })
    };
  }

  async run(job: EngineJob): Promise<EngineResult> {
    const binary = resolveClaudeBinary();
    if (!binary) return { ok: false, text: "", error: "Claude Code CLI not found.", durationMs: 0 };
    fs.mkdirSync(job.cwd, { recursive: true });
    return runClaudeJson({
      binary,
      args: claudeJobArgs(job),
      cwd: job.cwd,
      prompt: job.prompt,
      timeoutMs: job.timeoutMs,
      maxTurns: job.maxTurns ?? 30
    });
  }
}
