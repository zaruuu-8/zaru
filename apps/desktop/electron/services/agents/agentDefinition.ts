import { parseFrontmatter, toFrontmatter } from "@zaru/memory";
import { slugify } from "../jarvis/jarvisVault.js";

/**
 * An agent is a folder in the Vault: Agents/<slug>/AGENT.md holds its settings
 * (YAML frontmatter) and instructions (body). Users can read and edit it in Obsidian.
 */
export interface AgentDefinition {
  slug: string;
  name: string;
  description: string;
  /** "research": works in its own scratch folder. "code": works in a git worktree of `workspace`. */
  kind: "research" | "code";
  model: string;
  tools: string[];
  /** Project root for code agents; must be one of the approved Codex roots. */
  workspace?: string;
  maxTurns: number;
  timeoutMin: number;
  enabled: boolean;
  instructions: string;
  /** Code agents: who writes the code — "auto" (Routing.md code chain) or a model id like "codex:gpt-6.2-sol". */
  writer?: string;
  /** Code agents: who reviews the diff — a model id like "claude:opus", or "none". */
  reviewer?: string;
  /** Skill library refs copied into the agent's working folder ("repo/skill", "repo/prefix*"). */
  skills: string[];
}

/** Default skills per starter agent (applied when an AGENT.md has no `skills` field yet). */
export const STARTER_SKILLS: Record<string, string[]> = {
  builder: ["ponytail/ponytail", "skills/tdd", "skills/diagnosing-bugs"],
  researcher: ["skills/research", "humanizer/humanizer"]
};

/** Skills the reviewer model gets when it checks a code agent's diff. */
export const REVIEW_SKILLS = [
  "ponytail/ponytail-review",
  "skills/code-review",
  "security-audit-skill/security-audit"
];

/** Tool risk levels (safe / monitor / ask / block): only the first three can be granted. */
export const SAFE_TOOLS = ["Read", "Glob", "Grep", "WebSearch", "WebFetch"] as const;
/** File edits are auto-accepted only inside the agent's working folder. */
export const MONITOR_TOOLS = ["Edit", "Write"] as const;
/** Shell commands an agent may be granted: checks and builds only, never installs or pushes. */
export const BASH_ALLOWLIST = [
  "Bash(git status:*)",
  "Bash(git diff:*)",
  "Bash(git log:*)",
  "Bash(ls:*)",
  "Bash(npm test:*)",
  "Bash(npm run test:*)",
  "Bash(npm run lint:*)",
  "Bash(npm run typecheck:*)",
  "Bash(npm run build:*)",
  "Bash(pnpm test:*)",
  "Bash(pnpm lint:*)",
  "Bash(pnpm typecheck:*)",
  "Bash(pnpm build:*)",
  "Bash(npx tsc:*)",
  "Bash(npx vitest:*)",
  "Bash(npx eslint:*)",
  "Bash(pytest:*)",
  "Bash(python -m pytest:*)"
] as const;

export type ToolRisk = "safe" | "monitor" | "ask" | "block";

export function toolRisk(tool: string): ToolRisk {
  if ((SAFE_TOOLS as readonly string[]).includes(tool)) return "safe";
  if ((MONITOR_TOOLS as readonly string[]).includes(tool)) return "monitor";
  if ((BASH_ALLOWLIST as readonly string[]).includes(tool)) return "ask";
  return "block";
}

/** Drops anything blocked (unrestricted Bash, MCP, unknown tools) and duplicates. */
export function sanitizeTools(tools: unknown): string[] {
  const list = Array.isArray(tools) ? tools : [];
  return [
    ...new Set(
      list
        .filter((tool): tool is string => typeof tool === "string")
        .map((tool) => tool.trim())
        .filter((tool) => toolRisk(tool) !== "block")
    )
  ];
}

export function parseAgent(slug: string, markdown: string): AgentDefinition {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const text = (key: string, fallback: string) =>
    typeof frontmatter[key] === "string" && String(frontmatter[key]).trim()
      ? String(frontmatter[key]).trim()
      : fallback;
  const number = (key: string, fallback: number, min: number, max: number) => {
    const value = Number(frontmatter[key]);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  };
  const kind = frontmatter.kind === "code" ? "code" : "research";
  const workspace = text("workspace", "");
  return {
    slug,
    name: text("name", slug),
    description: text("description", ""),
    kind,
    model: text("model", "sonnet"),
    tools: sanitizeTools(frontmatter.tools),
    ...(workspace ? { workspace } : {}),
    maxTurns: number("max_turns", 30, 1, 100),
    timeoutMin: number("timeout_min", 20, 1, 120),
    enabled: frontmatter.enabled !== false,
    instructions: body.replace(/^#\s+.*\n+/, "").trim(),
    skills: Array.isArray(frontmatter.skills)
      ? frontmatter.skills.filter((item): item is string => typeof item === "string" && item.trim() !== "")
      : (STARTER_SKILLS[slug] ?? []),
    ...(kind === "code" ? { writer: text("writer", "auto"), reviewer: text("reviewer", "claude:opus") } : {})
  };
}

export function renderAgent(agent: Omit<AgentDefinition, "slug">): string {
  return `${toFrontmatter({
    type: "agent",
    name: agent.name,
    description: agent.description,
    kind: agent.kind,
    model: agent.model,
    tools: sanitizeTools(agent.tools),
    ...(agent.workspace ? { workspace: agent.workspace } : {}),
    max_turns: agent.maxTurns,
    timeout_min: agent.timeoutMin,
    enabled: agent.enabled,
    skills: agent.skills,
    ...(agent.kind === "code"
      ? { writer: agent.writer ?? "auto", reviewer: agent.reviewer ?? "claude:opus" }
      : {})
  })}# ${agent.name}

${agent.instructions.trim()}
`;
}

export function agentSlug(name: string): string {
  return slugify(name, 40);
}

/** Starter agents created on first use. Edit them freely in Obsidian. */
export function starterAgents(projectRoot?: string): Array<Omit<AgentDefinition, "slug">> {
  return [
    {
      name: "Builder",
      description: "Пишет и правит код в одобренном проекте, проверяет тестами, сдаёт ветку на ревью.",
      kind: "code",
      model: "sonnet",
      tools: [...SAFE_TOOLS.filter((tool) => !tool.startsWith("Web")), ...MONITOR_TOOLS, ...BASH_ALLOWLIST],
      ...(projectRoot ? { workspace: projectRoot } : {}),
      maxTurns: 40,
      timeoutMin: 30,
      enabled: true,
      writer: "auto",
      reviewer: "claude:opus",
      skills: STARTER_SKILLS.builder!,
      instructions: `Ты Билдер — инженер в команде Zaru. Работаешь в отдельной git-ветке проекта.

- Сначала изучи код рядом с задачей и следуй принятым в проекте подходам.
- Делай минимальное изменение, которое решает задачу. Не трогай лишнее.
- Проверь результат доступными командами (typecheck, тесты, линтер). Если что-то не проходит — исправь или честно опиши.
- Не устанавливай пакеты, не пушь, не меняй настройки окружения.
- В отчёте: что изменено и почему, как проверено, что осталось.`
    },
    {
      name: "Researcher",
      description: "Ищет информацию в интернете и заметках, сводит в короткий отчёт с источниками.",
      kind: "research",
      model: "sonnet",
      tools: [...SAFE_TOOLS, ...MONITOR_TOOLS],
      maxTurns: 25,
      timeoutMin: 20,
      enabled: true,
      skills: STARTER_SKILLS.researcher!,
      instructions: `Ты Ресёрчер в команде Zaru.

- Ищи в нескольких источниках, сверяй факты, указывай ссылки.
- Пиши кратко: главное в начале, детали ниже.
- Итог сохраняй в файл report.md в рабочей папке.
- Если данных не хватает — так и скажи, не выдумывай.`
    }
  ];
}
