import { describe, expect, it } from "vitest";
import { classifySkill, skillDefinitions } from "./skillRegistry.js";

describe("skill routing", () => {
  it.each([
    ["Give me my morning brief", "morning.brief"],
    ["Спланируй день", "day.plan"],
    ["Подведи итог дня", "day.close"],
    ["Запомни это в Obsidian", "memory.capture"],
    ["Найди в заметках запуск", "vault.search"],
    ["Ask Codex to review this project", "codex.task"]
  ])("routes %s deterministically", (input, expected) => {
    expect(classifySkill(input)).toBe(expected);
  });

  it("marks computer and Codex skills as restricted", () => {
    expect(skillDefinitions.find((skill) => skill.id === "computer.assist")?.risk).toBe(
      "restricted"
    );
    expect(skillDefinitions.find((skill) => skill.id === "codex.task")?.risk).toBe("restricted");
  });
});
