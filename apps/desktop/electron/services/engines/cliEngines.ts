import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { terminate } from "../providers/claudeCodeProvider.js";
import type { EngineAdapter, EngineId, EngineJob, EngineResult, EngineStatus } from "./types.js";

interface CliEngineConfig {
  id: EngineId;
  label: string;
  binaries: string[];
  setupHint: string;
  /** Command that exits 0 / prints "logged in" when the CLI is signed in. */
  statusArgs: string[];
  signedInPattern: RegExp;
  args(job: EngineJob): string[];
  /** Until a live run proves the CLI's permission flags, these engines only read. */
  maxAccess: "none" | "read" | "write";
}

function findBinary(names: string[]): string | undefined {
  const home = os.homedir();
  const dirs = [
    path.join(home, ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    ...(process.env.PATH ?? "").split(path.delimiter)
  ];
  for (const name of names) {
    for (const candidate of name.includes("/") ? [name] : dirs.map((dir) => path.join(dir, name))) {
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {
        // try the next location
      }
    }
  }
  return undefined;
}

/** Engines driven by a plain "prompt in, answer on stdout" CLI. */
export class CliEngine implements EngineAdapter {
  readonly id: EngineId;
  readonly label: string;

  constructor(private readonly config: CliEngineConfig) {
    this.id = config.id;
    this.label = config.label;
  }

  get maxAccess(): "none" | "read" | "write" {
    return this.config.maxAccess;
  }

  async detect(): Promise<EngineStatus> {
    const binary = findBinary(this.config.binaries);
    if (!binary) {
      return {
        id: this.id,
        label: this.label,
        installed: false,
        signedIn: false,
        detail: `${this.label} not found.`,
        setupHint: this.config.setupHint
      };
    }
    const output = await new Promise<{ code: number; text: string }>((resolve) =>
      execFile(binary, this.config.statusArgs, { timeout: 10_000 }, (error, stdout, stderr) =>
        resolve({ code: error ? 1 : 0, text: `${stdout}${stderr}` })
      )
    );
    const signedIn = output.code === 0 && this.config.signedInPattern.test(output.text);
    return {
      id: this.id,
      label: this.label,
      installed: true,
      signedIn,
      binary,
      detail: signedIn
        ? `Ready (${this.config.maxAccess === "write" ? "can edit" : "read-only until verified"}).`
        : output.text.trim().split("\n")[0] || "Not signed in.",
      ...(signedIn ? {} : { setupHint: this.config.setupHint })
    };
  }

  async run(job: EngineJob): Promise<EngineResult> {
    const binary = findBinary(this.config.binaries);
    const started = Date.now();
    if (!binary) return { ok: false, text: "", error: `${this.label} not found.`, durationMs: 0 };
    const order = ["none", "read", "write"] as const;
    const access = order[Math.min(order.indexOf(job.access), order.indexOf(this.config.maxAccess))]!;
    const prompt = [job.systemPrompt, job.prompt].filter(Boolean).join("\n\n");
    fs.mkdirSync(job.cwd, { recursive: true });
    return new Promise((resolve) => {
      const child = spawn(binary, this.config.args({ ...job, access, prompt }), {
        cwd: job.cwd,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.stderr.on("data", (chunk: string) => (stderr = (stderr + chunk).slice(-4000)));
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        terminate(child);
      }, job.timeoutMs);
      const finish = (result: Omit<EngineResult, "durationMs">) => {
        clearTimeout(timer);
        resolve({ ...result, durationMs: Date.now() - started });
      };
      child.once("error", (error) => finish({ ok: false, text: "", error: error.message }));
      child.once("close", (code) => {
        const text = stdout.trim();
        if (timedOut) return finish({ ok: false, text, error: "time limit reached" });
        if (code !== 0 || !text) {
          return finish({ ok: false, text, error: stderr.trim().split("\n").slice(-3).join(" ") || `exit ${code}` });
        }
        finish({ ok: true, text });
      });
    });
  }
}

/** Cursor Agent CLI on the Cursor plan (e.g. Grok included in the plan). */
export function cursorEngine(): CliEngine {
  return new CliEngine({
    id: "cursor",
    label: "Cursor Agent",
    binaries: ["cursor-agent", "agent"],
    setupHint: "curl https://cursor.com/install -fsS | bash, then `cursor-agent login`",
    statusArgs: ["status"],
    signedInPattern: /logged in|authenticated/i,
    maxAccess: "read",
    args: (job) => [
      "-p",
      job.prompt,
      "--model",
      job.model,
      "--output-format",
      "text",
      ...(job.access === "write" ? ["--force"] : [])
    ]
  });
}

/** Gemini CLI on the Google plan (prepared for later; read-only until verified). */
export function geminiEngine(): CliEngine {
  return new CliEngine({
    id: "gemini",
    label: "Gemini CLI",
    binaries: ["gemini"],
    setupHint: "npm install -g @google/gemini-cli, then run `gemini` once to sign in",
    statusArgs: ["--version"],
    signedInPattern: /\d+\.\d+/,
    maxAccess: "read",
    args: (job) => ["-p", job.prompt, "-m", job.model]
  });
}
