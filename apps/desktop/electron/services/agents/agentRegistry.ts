import fs from "node:fs/promises";
import path from "node:path";
import {
  agentSlug,
  parseAgent,
  renderAgent,
  starterAgents,
  type AgentDefinition
} from "./agentDefinition.js";

/**
 * Agents live in the managed Vault folder:
 *   Agents/<slug>/AGENT.md      settings + instructions (editable in Obsidian)
 *   Agents/<slug>/Memory.md     what the agent learned across runs
 *   Agents/<slug>/Runs/*.md     one report per run
 *   Agents/<slug>/Outputs/...   files a research agent produced
 */
const MEMORY_LIMIT = 6_000;

export class AgentRegistry {
  constructor(private readonly root: string) {}

  get agentsDir(): string {
    return path.join(this.root, "Agents");
  }

  async list(): Promise<AgentDefinition[]> {
    let slugs: string[] = [];
    try {
      slugs = await fs.readdir(this.agentsDir);
    } catch {
      return [];
    }
    const agents: AgentDefinition[] = [];
    for (const slug of slugs.sort()) {
      const markdown = await this.read(slug, "AGENT.md");
      if (markdown) agents.push(parseAgent(slug, markdown));
    }
    return agents;
  }

  async get(slug: string): Promise<AgentDefinition | undefined> {
    const markdown = await this.read(slug, "AGENT.md");
    return markdown ? parseAgent(slug, markdown) : undefined;
  }

  /** Finds an agent by slug or display name, case-insensitively ("builder", "Билдер" via aliases). */
  async find(name: string): Promise<AgentDefinition | undefined> {
    const wanted = name.trim().toLowerCase();
    const aliases: Record<string, string> = {
      билдер: "builder",
      билдеру: "builder",
      билдера: "builder",
      ресёрчер: "researcher",
      ресерчер: "researcher",
      ресёрчеру: "researcher",
      ресерчеру: "researcher"
    };
    const target = aliases[wanted] ?? wanted;
    return (await this.list()).find(
      (agent) => agent.slug === target || agent.name.toLowerCase() === target
    );
  }

  async create(agent: Omit<AgentDefinition, "slug">): Promise<AgentDefinition> {
    const base = agentSlug(agent.name);
    let slug = base;
    for (let n = 2; await this.exists(slug); n += 1) slug = `${base}-${n}`;
    await this.write(slug, "AGENT.md", renderAgent(agent));
    await this.write(
      slug,
      "Memory.md",
      `# ${agent.name} — память\n\nЗдесь агент копит выводы между запусками. Можно править вручную.\n`
    );
    return { ...agent, slug };
  }

  /** Creates the starter agents (Builder, Researcher) the first time the registry is empty. */
  async ensureStarters(projectRoot?: string): Promise<void> {
    if ((await this.list()).length) return;
    for (const agent of starterAgents(projectRoot)) await this.create(agent);
  }

  async readMemory(slug: string): Promise<string> {
    return (await this.read(slug, "Memory.md")).slice(-MEMORY_LIMIT);
  }

  async appendMemory(slug: string, day: string, lessons: string[]): Promise<void> {
    if (!lessons.length) return;
    let memory = await this.read(slug, "Memory.md");
    memory = `${memory.trimEnd()}\n\n## ${day}\n\n${lessons.map((item) => `- ${item}`).join("\n")}\n`;
    // Keep the head (title) and the most recent lessons when it grows too long.
    if (memory.length > MEMORY_LIMIT * 2) {
      const head = memory.slice(0, memory.indexOf("\n## ") + 1);
      memory = head + memory.slice(-(MEMORY_LIMIT * 2 - head.length));
    }
    await this.write(slug, "Memory.md", memory);
  }

  async writeRun(slug: string, name: string, markdown: string): Promise<string> {
    const relative = path.posix.join("Runs", `${name}.md`);
    await this.write(slug, relative, markdown);
    return path.posix.join("Agents", slug, relative);
  }

  async copyOutput(slug: string, runName: string, source: string): Promise<string> {
    const relative = path.posix.join("Outputs", runName, path.basename(source));
    const target = this.resolve(slug, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(source, target);
    return path.posix.join("Agents", slug, relative);
  }

  private async exists(slug: string): Promise<boolean> {
    return fs
      .stat(path.join(this.agentsDir, slug))
      .then(() => true)
      .catch(() => false);
  }

  private resolve(slug: string, relative: string): string {
    const base = path.resolve(this.agentsDir, slug);
    const target = path.resolve(base, relative);
    if (!base.startsWith(path.resolve(this.agentsDir) + path.sep) || !target.startsWith(base + path.sep)) {
      throw new Error(`Path escapes the agent folder: ${slug}/${relative}`);
    }
    return target;
  }

  private async read(slug: string, relative: string): Promise<string> {
    try {
      return await fs.readFile(this.resolve(slug, relative), "utf8");
    } catch {
      return "";
    }
  }

  private async write(slug: string, relative: string, markdown: string): Promise<void> {
    const target = this.resolve(slug, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.zaru-tmp`;
    await fs.writeFile(temporary, markdown, "utf8");
    await fs.rename(temporary, target);
  }
}
