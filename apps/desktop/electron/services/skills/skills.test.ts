// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SkillLibrary } from "./skillLibrary.js";
import { claudeJobArgs } from "../engines/claudeEngine.js";
import { buildAgentArgs } from "../agents/agentRunner.js";
import { parseAgent, renderAgent, starterAgents } from "../agents/agentDefinition.js";
import { parseFactoryReply } from "../agents/agentFactory.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function write(file: string, text: string) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}

async function fakeVendor() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-skills-")));
  roots.push(root);
  const vendor = path.join(root, "vendor");
  const skill = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\n# ${name}\n`;
  await write(path.join(vendor, "jake__instagram-agent-skill/skills/ig-reel/SKILL.md"), skill("ig-reel", "Writes reels"));
  await write(path.join(vendor, "jake__instagram-agent-skill/skills/ig-reel/references/hooks.md"), "26 hooks");
  await write(path.join(vendor, "jake__instagram-agent-skill/skills/ig-reel/hooks.json"), "{}");
  await write(path.join(vendor, "jake__instagram-agent-skill/skills/ig-plan/SKILL.md"), skill("ig-plan", "Plans the week"));
  await write(path.join(vendor, "jake__instagram-agent-skill/.cursor/skills/ig-reel/SKILL.md"), skill("ig-reel", "cursor copy"));
  await write(
    path.join(vendor, "blader__humanizer/SKILL.md"),
    "---\nname: humanizer\ndescription: |\n  Rewrite AI-sounding text\n  so it reads human.\n---\n"
  );
  await write(path.join(vendor, "blader__humanizer/node_modules/x/SKILL.md"), skill("x", "dependency"));
  return { root, library: new SkillLibrary(vendor) };
}

describe("skill library", () => {
  it("indexes canonical skills and skips tool-specific copies and dependencies", async () => {
    const { library } = await fakeVendor();
    const skills = await library.list();
    expect(skills.map((skill) => skill.id)).toEqual([
      "humanizer/humanizer",
      "instagram-agent-skill/ig-plan",
      "instagram-agent-skill/ig-reel"
    ]);
    expect(skills[0]!.description).toBe("Rewrite AI-sounding text so it reads human.");
    expect(skills[2]!.dir).not.toContain(".cursor");
  });

  it("resolves prefixes and reports unknown refs", async () => {
    const { library } = await fakeVendor();
    const { skills, missing } = await library.resolve(["instagram-agent-skill/ig-*", "nope/x"]);
    expect(skills.map((skill) => skill.name).sort()).toEqual(["ig-plan", "ig-reel"]);
    expect(missing).toEqual(["nope/x"]);
  });

  it("installs skills for Claude and Codex without hooks, and keeps them out of git commits", async () => {
    const { library, root } = await fakeVendor();
    const work = path.join(root, "repo");
    await fs.mkdir(work);
    execFileSync("git", ["init", "-q"], { cwd: work });
    const { installed } = await library.install(["instagram-agent-skill/ig-reel", "humanizer/humanizer"], work);
    expect(installed.sort()).toEqual(["humanizer/humanizer", "instagram-agent-skill/ig-reel"]);
    for (const base of [".claude/skills", ".agents/skills"]) {
      expect(await fs.readFile(path.join(work, base, "ig-reel/references/hooks.md"), "utf8")).toBe("26 hooks");
      await expect(fs.stat(path.join(work, base, "ig-reel/hooks.json"))).rejects.toThrow();
      await expect(fs.stat(path.join(work, base, "humanizer/node_modules"))).rejects.toThrow();
    }
    const exclude = await fs.readFile(path.join(work, ".git/info/exclude"), "utf8");
    expect(exclude).toContain(".claude/skills/");
    expect(execFileSync("git", ["status", "--porcelain"], { cwd: work, encoding: "utf8" })).toBe("");
  });
});

describe("skills in engine and agent sessions", () => {
  it("turns on the Skill tool and project skills only when a job has skills", () => {
    const job = { prompt: "p", cwd: "/w", model: "sonnet", access: "none" as const, timeoutMs: 1 };
    const plain = claudeJobArgs(job);
    expect(plain[plain.indexOf("--setting-sources") + 1]).toBe("");
    const withSkills = claudeJobArgs({ ...job, skills: ["humanizer/humanizer"] });
    expect(withSkills[withSkills.indexOf("--setting-sources") + 1]).toBe("project");
    expect(withSkills.slice(withSkills.indexOf("--tools"), withSkills.indexOf("--allowedTools"))).toContain("Skill");
    expect(withSkills[withSkills.indexOf("--disallowedTools") + 1]).toBe("Bash");

    const builder = parseAgent("builder", renderAgent(starterAgents("/repo")[0]!));
    const args = buildAgentArgs(builder, "s", true);
    expect(args).toContain("Skill");
    expect(args[args.indexOf("--setting-sources") + 1]).toBe("project");
  });

  it("gives starter agents default skills and keeps factory skills", () => {
    expect(parseAgent("builder", "---\nname: Builder\nkind: code\n---\n# Builder\nx").skills).toContain("ponytail/ponytail");
    expect(parseAgent("custom", "---\nname: Custom\nskills: [humanizer/humanizer]\n---\nx").skills).toEqual([
      "humanizer/humanizer"
    ]);
    const agent = parseFactoryReply(
      '{"name":"Strategist","instructions":"Ты стратег","skills":["instagram-agent-skill/ig-plan",7]}',
      { model: "sonnet" }
    );
    expect(agent.skills).toEqual(["instagram-agent-skill/ig-plan"]);
  });
});
