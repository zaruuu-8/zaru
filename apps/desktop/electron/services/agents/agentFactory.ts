import {
  BASH_ALLOWLIST,
  MONITOR_TOOLS,
  SAFE_TOOLS,
  sanitizeTools,
  type AgentDefinition
} from "./agentDefinition.js";

/** Meta-prompt: turns the user's description into an agent definition (JSON only). */
export const AGENT_FACTORY_PROMPT = [
  "You design small, focused AI agents for the user's personal assistant system Zaru.",
  "The user describes an agent in their own words. Reply with ONLY a JSON object:",
  '{"name": "...", "description": "...", "kind": "research" | "code", "tools": ["..."], "max_turns": 25, "instructions": "...", "skills": ["..."]}',
  "- name: short, one or two words (e.g. \"Strategist\", \"Editor\"). description: one sentence, user's language.",
  '- kind: "code" only if the agent must change source code in a software project; otherwise "research".',
  `- tools: choose the minimum from ${JSON.stringify([...SAFE_TOOLS, ...MONITOR_TOOLS])}.`,
  `  Code agents may also use these exact shell patterns: ${JSON.stringify(BASH_ALLOWLIST)}.`,
  "  Nothing else is available: no unrestricted shell, no messaging, no publishing.",
  "- instructions: Markdown in the user's language, addressed to the agent ('Ты …'): role, how to work step by step,",
  "  quality bar, what files to save in its working folder, and what it must never do (publish, send, buy, delete).",
  "- max_turns: 10–60 depending on how much work one run needs.",
  '- skills: up to 8 ids from the skill catalog below that this agent should use (e.g. "instagram-agent-skill/ig-reel"); [] if none fit.'
].join("\n");

export function parseFactoryReply(
  text: string,
  defaults: { model: string; projectRoot?: string }
): Omit<AgentDefinition, "slug"> {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("The agent factory did not return JSON.");
  // Shape of the reply: {"name","description","kind","tools","max_turns","instructions","skills"}.
  const value = JSON.parse(json) as Record<string, unknown>;
  const name = typeof value.name === "string" ? value.name.trim().slice(0, 40) : "";
  const instructions = typeof value.instructions === "string" ? value.instructions.trim() : "";
  if (!name || !instructions) throw new Error("The agent factory returned an incomplete agent.");
  const kind = value.kind === "code" ? "code" : "research";
  let tools = sanitizeTools(value.tools);
  // Research agents never get the shell, even from the allowlist.
  if (kind === "research") tools = tools.filter((tool) => !tool.startsWith("Bash("));
  if (!tools.length) tools = [...SAFE_TOOLS];
  const turns = Number(value.max_turns);
  return {
    name,
    description: typeof value.description === "string" ? value.description.trim().slice(0, 200) : "",
    kind,
    model: defaults.model,
    tools,
    ...(kind === "code" && defaults.projectRoot ? { workspace: defaults.projectRoot } : {}),
    maxTurns: Number.isFinite(turns) ? Math.max(5, Math.min(60, Math.round(turns))) : 25,
    timeoutMin: 20,
    enabled: true,
    instructions,
    skills: Array.isArray(value.skills)
      ? value.skills.filter((item): item is string => typeof item === "string").slice(0, 8)
      : []
  };
}
