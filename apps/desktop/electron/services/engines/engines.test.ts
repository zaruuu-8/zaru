// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { classifyTask, parseRoutingNote, renderRoutingNote, routeTask } from "./router.js";
import { claudeJobArgs } from "./claudeEngine.js";
import { codexJobArgs } from "./codexEngine.js";
import { EngineHub } from "./hub.js";
import type { EngineAdapter, EngineId, EngineJob, EngineResult } from "./types.js";
import { AgentRegistry } from "../agents/agentRegistry.js";
import { runAgent } from "../agents/agentRunner.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const all = new Set<EngineId>(["claude", "codex", "cursor", "gemini"]);

describe("task classification and routing", () => {
  it("sends each kind of task to the right lane", () => {
    const pick = (text: string, ready = all) => routeTask(text, ready)?.model.id;
    expect(pick("сколько будет 2+2?")).toBe("claude:haiku");
    expect(pick("Придумай стратегию контента для моих каналов на месяц и разбери риски")).toBe("claude:opus");
    expect(pick("Сделай дизайн лендинга для моего курса")).toBe("claude:opus");
    expect(pick("Напиши функцию парсинга CSV на TypeScript")).toBe("codex:gpt-6.2-sol");
    expect(pick("Перепиши весь проект с нуля на новый API, сложная миграция кода")).toBe("codex:gpt-6.2-astra");
    expect(pick("Проверь код в этой ветке")).toBe("claude:opus");
    expect(pick("Сгенерируй картинку обложки для рилса про сопромат")).toBe("codex:gpt-6.2-sol");
    expect(
      pick(
        "Расскажи подробнее, как мне лучше распределить учёбу и работу над блогом в течение недели, учитывая сессию"
      )
    ).toBe("claude:opus");
  });

  it("falls back down the chain when an engine is not connected", () => {
    const decision = routeTask("Напиши скрипт для переименования файлов", new Set<EngineId>(["claude"]));
    expect(decision?.model.id).toBe("claude:sonnet");
    expect(decision?.skipped).toEqual(["codex:gpt-6.2-sol", "cursor:grok"]);
    expect(routeTask("Сгенерируй картинку кота", new Set<EngineId>(["claude"]))).toBeUndefined();
  });

  it("reads chains and model names from Routing.md, ignoring unknown ids", () => {
    const note = renderRoutingNote()
      .replace("  quick:\n    - claude:haiku\n    - claude:sonnet", "  quick:\n    - cursor:grok\n    - made:up")
      .replace("cursor:grok: grok", "cursor:grok: grok-4.7");
    const { policy, catalog } = parseRoutingNote(note);
    expect(policy.quick).toEqual(["cursor:grok"]);
    expect(catalog.find((model) => model.id === "cursor:grok")?.model).toBe("grok-4.7");
    expect(routeTask("привет", all, policy, catalog)?.model.model).toBe("grok-4.7");
  });

  it("classifies short questions as quick and long deep ones as hard", () => {
    expect(classifyTask("который час?")).toMatchObject({ kind: "quick", complexity: 1 });
    expect(classifyTask("x ".repeat(400)).complexity).toBe(3);
  });
});

describe("engine command lines", () => {
  const job: EngineJob = { prompt: "p", cwd: "/w", model: "opus", access: "read", timeoutMs: 1000 };

  it("gives Claude only the access the job needs and never the shell", () => {
    const read = claudeJobArgs(job);
    expect(read[read.indexOf("--model") + 1]).toBe("opus");
    expect(read[read.indexOf("--disallowedTools") + 1]).toBe("Bash");
    expect(read).not.toContain("Write");
    expect(claudeJobArgs({ ...job, access: "write" })).toContain("acceptEdits");
    expect(claudeJobArgs({ ...job, access: "none" })[claudeJobArgs({ ...job, access: "none" }).indexOf("--tools") + 1]).toBe("");
  });

  it("runs Codex in its sandbox: read-only unless the job writes or draws", () => {
    const sandbox = (args: string[]) => args[args.indexOf("--sandbox") + 1];
    expect(sandbox(codexJobArgs({ ...job, model: "gpt-6.2-sol" }, "/tmp/o"))).toBe("read-only");
    expect(sandbox(codexJobArgs({ ...job, access: "write" }, "/tmp/o"))).toBe("workspace-write");
    expect(sandbox(codexJobArgs({ ...job, image: true }, "/tmp/o"))).toBe("workspace-write");
    expect(codexJobArgs(job, "/tmp/o")).not.toContain("--dangerously-bypass-approvals-and-sandbox");
  });
});

class FakeEngine implements EngineAdapter {
  calls: EngineJob[] = [];
  constructor(
    readonly id: EngineId,
    private readonly handler: (job: EngineJob) => Promise<EngineResult> | EngineResult,
    private readonly ready = true
  ) {}
  label = "fake";
  async detect() {
    return { id: this.id, label: this.id, installed: this.ready, signedIn: this.ready, detail: "" };
  }
  async run(job: EngineJob) {
    this.calls.push(job);
    return this.handler(job);
  }
}

describe("engine hub", () => {
  it("falls back to the next model when the first one fails", async () => {
    const codex = new FakeEngine("codex", () => ({ ok: false, text: "", error: "quota", durationMs: 5 }));
    const claude = new FakeEngine("claude", () => ({ ok: true, text: "done by claude", durationMs: 5 }));
    const hub = new EngineHub(async () => undefined, [claude, codex, new FakeEngine("cursor", () => ({ ok: false, text: "", durationMs: 1 }), false)]);
    const result = await hub.run("Напиши функцию сортировки", { prompt: "x", cwd: "/tmp", access: "write", timeoutMs: 1000 });
    expect(result.ok).toBe(true);
    expect(result.model.id).toBe("claude:sonnet");
    expect(result.failed).toEqual([{ model: "codex:gpt-6.2-sol", error: "quota" }]);
    expect(codex.calls[0]?.model).toBe("gpt-6.2-sol");
  });

  it("creates Routing.md in the Vault on first use", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-routing-"));
    roots.push(root);
    const hub = new EngineHub(async () => root, []);
    await hub.routing();
    expect(await fs.readFile(path.join(root, "Routing.md"), "utf8")).toContain("type: zaruRouting");
  });

  it("builder pipeline: Codex writes, Opus reviews, Codex fixes once", async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-pipeline-")));
    roots.push(root);
    const repo = path.join(root, "project");
    await fs.mkdir(repo);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    await fs.writeFile(path.join(repo, "sum.js"), "module.exports = (a, b) => a - b;\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");

    let writes = 0;
    const codex = new FakeEngine("codex", async (job) => {
      writes += 1;
      const body = writes === 1 ? "module.exports = (a, b) => a + b\n" : "module.exports = (a, b) => a + b;\n";
      await fs.writeFile(path.join(job.cwd, "sum.js"), body);
      return { ok: true, text: writes === 1 ? "Fixed sum." : "Added the semicolon.", durationMs: 5 };
    });
    const claude = new FakeEngine("claude", (job) => {
      expect(job.access).toBe("read");
      expect(job.prompt).toContain("+module.exports = (a, b) => a + b");
      return { ok: true, text: "CHANGES: missing semicolon\n- sum.js:1", durationMs: 5, costUsd: 0.02 };
    });
    const hub = new EngineHub(async () => undefined, [claude, codex]);
    const registry = new AgentRegistry(path.join(root, "vault"));
    await registry.ensureStarters(repo);
    const record = await runAgent({
      agent: (await registry.get("builder"))!,
      task: "Почини sum",
      registry,
      workRoot: path.join(root, "agents"),
      claudeBinary: "/bin/false",
      approvedRoots: [repo],
      hub
    });
    expect(record.status).toBe("done");
    expect(record.writer).toBe("GPT-6.2 Sol (Codex)");
    expect(record.reviewer).toBe("Claude Opus 5.5");
    expect(record.review).toBe("CHANGES: missing semicolon → fixed in a follow-up commit");
    expect(writes).toBe(2);
    expect(claude.calls[0]?.model).toBe("opus");
    expect(git("show", `${record.branch}:sum.js`)).toBe("module.exports = (a, b) => a + b;\n");
    expect(git("rev-list", "--count", `main..${record.branch}`).trim()).toBe("2");
    expect(await fs.readFile(path.join(repo, "sum.js"), "utf8")).toBe("module.exports = (a, b) => a - b;\n");
  });
});
