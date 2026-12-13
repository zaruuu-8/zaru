// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseAgent, renderAgent, sanitizeTools, starterAgents } from "./agentDefinition.js";
import { AgentRegistry } from "./agentRegistry.js";
import { buildAgentArgs, extractLessons, runAgent } from "./agentRunner.js";
import { parseFactoryReply } from "./agentFactory.js";
import { parseAgentCommand } from "./agentCommands.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function temp(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-agents-")));
  roots.push(root);
  return root;
}

describe("agent definition and tool policy", () => {
  it("round-trips AGENT.md and blocks dangerous tools", () => {
    const markdown = renderAgent({ ...starterAgents("/repo")[0]!, tools: ["Read", "Bash", "mcp__gmail__send", "Edit", "Bash(npm test:*)"] });
    const agent = parseAgent("builder", markdown);
    expect(agent.name).toBe("Builder");
    expect(agent.kind).toBe("code");
    expect(agent.workspace).toBe("/repo");
    expect(agent.tools).toEqual(["Read", "Edit", "Bash(npm test:*)"]);
    expect(agent.instructions).toContain("Ты Билдер");
  });

  it("builds a headless session with only the granted tools", () => {
    const research = parseAgent("r", renderAgent(starterAgents()[1]!));
    const args = buildAgentArgs(research, "prompt");
    const tools = args.slice(args.indexOf("--tools") + 1, args.indexOf("--allowedTools"));
    expect(tools).toEqual(["Read", "Glob", "Grep", "WebSearch", "WebFetch", "Edit", "Write"]);
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("acceptEdits");

    const builder = parseAgent("b", renderAgent(starterAgents("/repo")[0]!));
    const builderArgs = buildAgentArgs(builder, "prompt");
    expect(builderArgs).not.toContain("--disallowedTools");
    expect(builderArgs).toContain("Bash(pnpm test:*)");
    expect(builderArgs).not.toContain("WebFetch");

    const readOnly = parseAgent("x", renderAgent({ ...starterAgents()[1]!, tools: ["Read"] }));
    expect(buildAgentArgs(readOnly, "p")[buildAgentArgs(readOnly, "p").indexOf("--permission-mode") + 1]).toBe("default");
  });

  it("factory output is sanitised: no shell for research agents, defaults filled in", () => {
    const agent = parseFactoryReply(
      'Here you go: {"name":"Strategist","description":"Plans content","kind":"research","tools":["WebSearch","Bash","Bash(npm test:*)","Write"],"max_turns":500,"instructions":"Ты стратег."}',
      { model: "sonnet", projectRoot: "/repo" }
    );
    expect(agent.tools).toEqual(["WebSearch", "Write"]);
    expect(agent.maxTurns).toBe(60);
    expect(agent.workspace).toBeUndefined();
    expect(sanitizeTools(["Read", "Read", 5])).toEqual(["Read"]);
  });

  it("pulls lessons from the report", () => {
    expect(
      extractLessons("Done.\n\n## Заметки на будущее\n\n- В проекте pnpm, а не npm\n- Тесты лежат в tests/\n")
    ).toEqual(["В проекте pnpm, а не npm", "Тесты лежат в tests/"]);
    expect(extractLessons("No lessons here")).toEqual([]);
  });
});

describe("agent commands", () => {
  it("recognises create, list and run phrases", () => {
    expect(parseAgentCommand("Создай агента, который ищет гранты для студентов")).toEqual({
      kind: "create",
      description: "который ищет гранты для студентов"
    });
    expect(parseAgentCommand("какие у меня есть агенты?")).toEqual({ kind: "list" });
    expect(parseAgentCommand("@builder: почини тест")).toEqual({ kind: "run", agent: "builder", task: "почини тест" });
    expect(parseAgentCommand("Попроси Билдера добавить кнопку")).toEqual({
      kind: "run",
      agent: "Билдера",
      task: "добавить кнопку"
    });
    expect(parseAgentCommand("как дела?")).toBeUndefined();
  });
});

describe("agent registry and runs", () => {
  it("creates starters once, finds agents by Russian name and keeps memory", async () => {
    const root = await temp();
    const registry = new AgentRegistry(root);
    await registry.ensureStarters("/repo");
    await registry.ensureStarters("/repo");
    expect((await registry.list()).map((agent) => agent.slug)).toEqual(["builder", "researcher"]);
    expect((await registry.find("Билдера"))?.slug).toBe("builder");
    await registry.appendMemory("researcher", "2026-11-28", ["Use primary sources"]);
    expect(await registry.readMemory("researcher")).toContain("- Use primary sources");
  });

  it("runs a research agent in a scratch folder and files the report in the Vault", async () => {
    const root = await temp();
    const registry = new AgentRegistry(path.join(root, "vault"));
    await registry.ensureStarters();
    const agent = (await registry.get("researcher"))!;
    let seenArgs: string[] = [];
    const record = await runAgent({
      agent,
      task: "Сравни три бесплатных планировщика",
      registry,
      workRoot: path.join(root, "agents"),
      claudeBinary: "/bin/false",
      approvedRoots: [],
      runClaude: async (input) => {
        seenArgs = input.args;
        await fs.writeFile(path.join(input.cwd, "report.md"), "# Сравнение\n");
        return {
          ok: true,
          text: "Сравнил три планировщика.\n\n## Заметки на будущее\n\n- Пользователь любит таблицы",
          costUsd: 0.05,
          turns: 6,
          durationMs: 20
        };
      }
    });
    expect(record.status).toBe("done");
    expect(record.summary).toBe("Сравнил три планировщика.");
    expect(seenArgs.join(" ")).toContain("Ты Ресёрчер");
    const report = await fs.readFile(path.join(root, "vault", record.report!), "utf8");
    expect(report).toContain("status: done");
    expect(report).toMatch(/\[\[Agents\/researcher\/Outputs\/.+\/report\.md\]\]/);
    expect(await registry.readMemory("researcher")).toContain("Пользователь любит таблицы");
  });

  it("runs a code agent on its own branch in an approved repo only", async () => {
    const root = await temp();
    const repo = path.join(root, "project");
    await fs.mkdir(repo);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    git("init", "-q", "-b", "main");
    await fs.writeFile(path.join(repo, "app.txt"), "v1\n");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");

    const registry = new AgentRegistry(path.join(root, "vault"));
    await registry.ensureStarters(repo);
    const builder = (await registry.get("builder"))!;
    const options = {
      agent: builder,
      task: "Bump app version",
      registry,
      workRoot: path.join(root, "agents"),
      claudeBinary: "/bin/false",
      runClaude: async (input: { cwd: string }) => {
        await fs.writeFile(path.join(input.cwd, "app.txt"), "v2\n");
        return { ok: true, text: "Bumped to v2.", durationMs: 5 };
      }
    };

    await expect(runAgent({ ...options, approvedRoots: [path.join(root, "elsewhere")] })).rejects.toThrow(
      /not an approved project/
    );

    const record = await runAgent({ ...options, approvedRoots: [repo] });
    expect(record.status).toBe("done");
    expect(record.branch).toMatch(/^zaru\/builder\//);
    expect(record.diffStat).toContain("app.txt");
    // The user's branch is untouched; the change lives on the agent's branch.
    expect(await fs.readFile(path.join(repo, "app.txt"), "utf8")).toBe("v1\n");
    expect(git("show", `${record.branch}:app.txt`)).toBe("v2\n");
    expect(git("rev-parse", "--abbrev-ref", "HEAD").trim()).toBe("main");
  });
});
