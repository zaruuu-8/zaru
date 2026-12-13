import { spawn } from "node:child_process";
import { claudeEnv, terminate } from "../providers/claudeCodeProvider.js";

export interface ClaudeRunOutput {
  ok: boolean;
  text: string;
  error?: string;
  costUsd?: number;
  turns?: number;
  durationMs: number;
}

/**
 * One headless `claude -p --output-format json` session on the subscription:
 * prompt via stdin, hard time limit, the final result parsed from stdout.
 */
export function runClaudeJson(input: {
  binary: string;
  args: string[];
  cwd: string;
  prompt: string;
  timeoutMs: number;
  maxTurns: number;
}): Promise<ClaudeRunOutput> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(input.binary, input.args, {
      cwd: input.cwd,
      env: claudeEnv(),
      stdio: ["pipe", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => (stdout += chunk));
    child.stderr.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
    const timer = setTimeout(() => {
      timedOut = true;
      terminate(child);
    }, input.timeoutMs);
    child.stdin.on("error", () => undefined);
    child.stdin.end(input.prompt);
    const finish = (output: Omit<ClaudeRunOutput, "durationMs">) => {
      clearTimeout(timer);
      resolve({ ...output, durationMs: Date.now() - started });
    };
    child.once("error", (error) => finish({ ok: false, text: "", error: error.message }));
    child.once("close", () => {
      if (timedOut) {
        return finish({
          ok: false,
          text: "",
          error: `stopped after ${Math.round(input.timeoutMs / 60_000)} min time limit`
        });
      }
      try {
        const result = JSON.parse(stdout.trim().split("\n").at(-1) ?? "") as {
          subtype?: string;
          is_error?: boolean;
          result?: string;
          total_cost_usd?: number;
          num_turns?: number;
        };
        const extra = {
          ...(result.total_cost_usd !== undefined ? { costUsd: result.total_cost_usd } : {}),
          ...(result.num_turns !== undefined ? { turns: result.num_turns } : {})
        };
        if (result.is_error || (result.subtype && result.subtype !== "success")) {
          return finish({
            ok: false,
            text: result.result ?? "",
            error:
              result.subtype === "error_max_turns"
                ? `hit the ${input.maxTurns}-turn limit`
                : (result.result ?? result.subtype ?? "Claude Code reported an error"),
            ...extra
          });
        }
        finish({ ok: true, text: result.result ?? "", ...extra });
      } catch {
        finish({
          ok: false,
          text: "",
          error: stderr.trim() || "Claude Code returned no readable result."
        });
      }
    });
  });
}
