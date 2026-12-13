import { execFile } from "node:child_process";
import type { Dirent } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * The skill library: third-party skill repositories cloned under
 * <userData>/skills/vendor/<owner>__<repo>. Skills are referenced as
 * "<repo>/<skill>" (e.g. "instagram-agent-skill/ig-reel"); "<repo>/ig-*" matches a prefix.
 *
 * Before a run, the requested skills are copied into the job's working folder:
 *   .claude/skills/<skill>   for Claude Code (needs --setting-sources project + the Skill tool)
 *   .agents/skills/<skill>   for Codex
 * Only the skill text and its own files are copied: never repository hooks or settings.
 */
export interface SkillInfo {
  id: string;
  repo: string;
  name: string;
  description: string;
  dir: string;
}

const SKIP_DIRS = new Set([".git", "node_modules", "examples", "tests", "test", ".github", "dist", "build"]);
const MAX_FILE_BYTES = 1_000_000;

export class SkillLibrary {
  private cache?: { at: number; skills: SkillInfo[] } | undefined;

  constructor(
    private readonly vendorDir: string,
    /** The user's own skills (e.g. style skills in the Vault), listed as "<repo>/<folder>". */
    private readonly ownRoots: () => Promise<Array<{ repo: string; dir: string }>> = async () => []
  ) {}

  /** Forget the cached index (after a new skill was written). */
  invalidate(): void {
    this.cache = undefined;
  }

  async list(): Promise<SkillInfo[]> {
    if (this.cache && Date.now() - this.cache.at < 60_000) return this.cache.skills;
    const skills = new Map<string, SkillInfo>();
    let repos: string[] = [];
    try {
      repos = (await fs.readdir(this.vendorDir)).filter((name) => name.includes("__"));
    } catch {
      repos = [];
    }
    for (const folder of repos.sort()) {
      const repo = folder.split("__")[1]!;
      for (const file of await findSkillFiles(path.join(this.vendorDir, folder))) {
        const dir = path.dirname(file);
        // Repositories ship copies for other tools in dot-folders (.cursor/, .gemini/…): skip those.
        const relative = path.relative(path.join(this.vendorDir, folder), dir);
        if (relative.split(path.sep).some((part) => part.startsWith("."))) continue;
        const markdown = await fs.readFile(file, "utf8");
        const name = relative === "" ? repo : path.basename(dir);
        const id = `${repo}/${name}`;
        const existing = skills.get(id);
        // Several copies of the same skill: keep the shortest path (the canonical one).
        if (existing && existing.dir.length <= dir.length) continue;
        skills.set(id, { id, repo, name, description: describe(markdown), dir });
      }
    }
    for (const root of await this.ownRoots().catch(() => [])) {
      let folders: Dirent[] = [];
      try {
        folders = await fs.readdir(root.dir, { withFileTypes: true });
      } catch {
        folders = [];
      }
      for (const folder of folders.filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))) {
        const file = path.join(root.dir, folder.name, "SKILL.md");
        const markdown = await fs.readFile(file, "utf8").catch(() => "");
        if (!markdown) continue;
        const id = `${root.repo}/${folder.name}`;
        skills.set(id, { id, repo: root.repo, name: folder.name, description: describe(markdown), dir: path.dirname(file) });
      }
    }
    const list = [...skills.values()].sort((a, b) => a.id.localeCompare(b.id));
    this.cache = { at: Date.now(), skills: list };
    return list;
  }

  /** Resolves refs ("repo/skill", "repo/prefix*") to skills; unknown refs are reported, not fatal. */
  async resolve(refs: string[]): Promise<{ skills: SkillInfo[]; missing: string[] }> {
    const all = await this.list();
    const found = new Map<string, SkillInfo>();
    const missing: string[] = [];
    for (const ref of refs) {
      const matches = ref.endsWith("*")
        ? all.filter((skill) => skill.id.startsWith(ref.slice(0, -1)))
        : all.filter((skill) => skill.id === ref);
      if (!matches.length) missing.push(ref);
      for (const skill of matches) found.set(skill.id, skill);
    }
    return { skills: [...found.values()], missing };
  }

  /**
   * Copies skills into a working folder for both Claude Code and Codex. In a git worktree the
   * folders are excluded from commits so the agent's branch only carries its real change.
   */
  async install(refs: string[], cwd: string): Promise<{ installed: string[]; missing: string[] }> {
    if (!refs.length) return { installed: [], missing: [] };
    const { skills, missing } = await this.resolve(refs);
    for (const skill of skills) {
      for (const base of [".claude/skills", ".agents/skills"]) {
        await copySkill(skill.dir, path.join(cwd, base, skill.name));
      }
    }
    await excludeFromGit(cwd, [".claude/skills/", ".agents/skills/"]);
    return { installed: skills.map((skill) => skill.id), missing };
  }
}

async function findSkillFiles(root: string, depth = 0): Promise<string[]> {
  if (depth > 5) return [];
  const found: string[] = [];
  let entries: Dirent[] = [];
  try {
    entries = await fs.readdir(root, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === "SKILL.md") found.push(path.join(root, entry.name));
    if (entry.isDirectory() && !SKIP_DIRS.has(entry.name) && entry.name !== "fixtures") {
      found.push(...(await findSkillFiles(path.join(root, entry.name), depth + 1)));
    }
  }
  return found;
}

function describe(markdown: string): string {
  const frontmatter = markdown.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? "";
  const block = frontmatter.match(/^description:\s*[|>]?-?\s*\n((?:[ \t]+.+\n?)+)/m)?.[1];
  const inline = frontmatter.match(/^description:\s*(.+)$/m)?.[1];
  const text = (block ?? inline ?? "").replace(/\s+/g, " ").replace(/^["']|["']$/g, "").trim();
  if (text && text !== "|" && text !== ">") return text.slice(0, 300);
  const heading = markdown.replace(/^---[\s\S]*?---/, "").match(/^#\s+(.+)$/m)?.[1];
  return (heading ?? "").slice(0, 300);
}

async function copySkill(source: string, target: string, depth = 0): Promise<void> {
  if (depth > 6) return;
  await fs.mkdir(target, { recursive: true });
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
    const from = path.join(source, entry.name);
    const to = path.join(target, entry.name);
    if (entry.isDirectory()) {
      await copySkill(from, to, depth + 1);
    } else if (entry.isFile()) {
      const stat = await fs.stat(from);
      // Hooks and plugin manifests never travel with the skill.
      if (stat.size > MAX_FILE_BYTES || /^(hooks|settings)(\.local)?\.json$/.test(entry.name)) continue;
      await fs.copyFile(from, to);
    }
  }
}

async function excludeFromGit(cwd: string, patterns: string[]): Promise<void> {
  const exclude = await new Promise<string | undefined>((resolve) =>
    execFile("git", ["rev-parse", "--git-path", "info/exclude"], { cwd }, (error, stdout) =>
      resolve(error ? undefined : stdout.trim())
    )
  );
  if (!exclude) return;
  const file = path.resolve(cwd, exclude);
  const current = await fs.readFile(file, "utf8").catch(() => "");
  const missing = patterns.filter((pattern) => !current.split("\n").includes(pattern));
  if (!missing.length) return;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${current && !current.endsWith("\n") ? "\n" : ""}${missing.join("\n")}\n`);
}
