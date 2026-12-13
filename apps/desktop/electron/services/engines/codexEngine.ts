import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { terminate } from "../providers/claudeCodeProvider.js";
import type { EngineAdapter, EngineJob, EngineResult, EngineStatus } from "./types.js";

/** Codex CLI ships inside the ChatGPT app; a standalone install also works. */
export function resolveCodexBinary(): string | undefined {
  const home = os.homedir();
  return [
    process.env.CODEX_BINARY,
    "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex",
    "/Applications/ChatGPT.app/Contents/Resources/codex",
    path.join(home, ".local/bin/codex"),
    "/opt/homebrew/bin/codex",
    "/usr/local/bin/codex",
    ...(process.env.PATH ?? "").split(path.delimiter).map((dir) => path.join(dir, "codex"))
  ].find((candidate) => {
    if (!candidate) return false;
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

const IMAGE_INSTRUCTIONS =
  "Use your image generation tool to create the image. Save every generated image as a PNG file " +
  "in the current working folder with a short descriptive file name, then list the file names.";

export function codexJobArgs(job: EngineJob, lastMessageFile: string): string[] {
  return [
    "exec",
    "--color",
    "never",
    "--skip-git-repo-check",
    "--ephemeral",
    "-m",
    job.model,
    // The sandbox decides what shell commands may do: read-only or writes inside cwd only.
    "--sandbox",
    job.access === "write" || job.image ? "workspace-write" : "read-only",
    "-C",
    job.cwd,
    "-o",
    lastMessageFile,
    "-"
  ];
}

/** Codex CLI on the ChatGPT plan: the main code writer and the image generator. */
export class CodexEngine implements EngineAdapter {
  id = "codex" as const;
  label = "Codex (ChatGPT)";

  async detect(): Promise<EngineStatus> {
    const binary = resolveCodexBinary();
    if (!binary) {
      return {
        id: this.id,
        label: this.label,
        installed: false,
        signedIn: false,
        detail: "Codex CLI not found.",
        setupHint: "Install the ChatGPT desktop app (it bundles Codex) or `brew install codex`"
      };
    }
    const status = await new Promise<string>((resolve) =>
      execFile(binary, ["login", "status"], { timeout: 10_000 }, (_error, stdout, stderr) =>
        resolve(`${stdout}${stderr}`)
      )
    );
    const signedIn = /logged in/i.test(status) && !/not logged in/i.test(status);
    return {
      id: this.id,
      label: this.label,
      installed: true,
      signedIn,
      binary,
      detail: signedIn ? status.trim().split("\n")[0]! : "Not signed in.",
      ...(signedIn ? {} : { setupHint: "Run `codex login` and sign in with ChatGPT" })
    };
  }

  async run(job: EngineJob): Promise<EngineResult> {
    const binary = resolveCodexBinary();
    const started = Date.now();
    if (!binary) return { ok: false, text: "", error: "Codex CLI not found.", durationMs: 0 };
    fs.mkdirSync(job.cwd, { recursive: true });
    const lastMessage = path.join(
      os.tmpdir(),
      `zaru-codex-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`
    );
    const prompt = [job.systemPrompt, job.prompt, job.image ? IMAGE_INSTRUCTIONS : ""]
      .filter(Boolean)
      .join("\n\n");
    return new Promise((resolve) => {
      const child = spawn(binary, codexJobArgs(job, lastMessage), {
        cwd: job.cwd,
        stdio: ["pipe", "ignore", "pipe"]
      });
      let stderr = "";
      let timedOut = false;
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
      const timer = setTimeout(() => {
        timedOut = true;
        terminate(child);
      }, job.timeoutMs);
      child.stdin.on("error", () => undefined);
      child.stdin.end(prompt);
      const finish = (result: Omit<EngineResult, "durationMs">) => {
        clearTimeout(timer);
        fs.rm(lastMessage, { force: true }, () => undefined);
        resolve({ ...result, durationMs: Date.now() - started });
      };
      child.once("error", (error) => finish({ ok: false, text: "", error: error.message }));
      child.once("close", (code) => {
        let text = "";
        try {
          text = fs.readFileSync(lastMessage, "utf8").trim();
        } catch {
          text = "";
        }
        if (timedOut) {
          return finish({ ok: false, text, error: `stopped after ${Math.round(job.timeoutMs / 60_000)} min time limit` });
        }
        if (code !== 0 || !text) {
          return finish({
            ok: false,
            text,
            error: stderr.trim().split("\n").slice(-3).join(" ") || `Codex exited with code ${code}`
          });
        }
        finish({ ok: true, text });
      });
    });
  }
}
