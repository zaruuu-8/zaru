import type { PermissionScope, SkillDefinition, SkillId } from "@zaru/shared";

export const skillDefinitions: SkillDefinition[] = [
  define("vault.search", "Search the Vault", "Find and cite relevant Obsidian notes.", "safe", [
    "memory.read"
  ]),
  define(
    "memory.capture",
    "Capture memory",
    "Save a Markdown memory inside the managed Zaru folder.",
    "confirm",
    ["memory.write"]
  ),
  define(
    "morning.brief",
    "Morning Brief",
    "Summarise today's Calendar, tasks, and relevant Vault context.",
    "safe",
    ["memory.read"]
  ),
  define(
    "day.plan",
    "Plan Today",
    "Create today's top-three plan in the managed Daily folder.",
    "confirm",
    ["memory.read", "memory.write"]
  ),
  define(
    "day.close",
    "Close Day",
    "Create a reflection note and queue tomorrow's focus.",
    "confirm",
    ["memory.write"]
  ),
  define(
    "system.openApp",
    "Open application",
    "Open an allowlisted macOS application.",
    "confirm",
    ["computer.openApp"]
  ),
  define(
    "computer.assist",
    "Computer assistance",
    "Prepare a visible plan for bounded Mac interaction.",
    "restricted",
    ["computer.interact"]
  ),
  define(
    "codex.task",
    "Codex task",
    "Plan and implement a coding task in an approved workspace.",
    "restricted",
    ["files.read", "files.write"]
  )
];

export function classifySkill(input: string): SkillId | undefined {
  const text = input.toLowerCase();
  if (/morning brief|утренн(ий|юю) (бриф|сводк)/i.test(text)) return "morning.brief";
  if (/plan (my )?day|план на день|спланируй день/i.test(text)) return "day.plan";
  if (/close (my )?day|подведи итог дня|закрыть день/i.test(text)) return "day.close";
  if (/remember this|запомни|сохрани.*(памят|brain|obsidian)/i.test(text)) return "memory.capture";
  if (/search.*(vault|brain|obsidian)|найди.*(vault|brain|obsidian|замет)/i.test(text))
    return "vault.search";
  if (/codex|исправь.*(код|проект)|implement.*project/i.test(text)) return "codex.task";
  return undefined;
}

function define(
  id: SkillId,
  title: string,
  description: string,
  risk: SkillDefinition["risk"],
  requiredPermissions: PermissionScope[]
): SkillDefinition {
  return { id, title, description, risk, requiredPermissions };
}
