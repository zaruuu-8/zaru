import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseScan, readScanContext, runOpportunityScan, scanDue, scanPrompt } from "./opportunityScan.js";

const dirs: string[] = [];
async function tempVault(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-scan-"));
  dirs.push(root);
  const managed = path.join(root, "Zaru AI");
  await fs.mkdir(path.join(managed, "Карьера", "Сканы"), { recursive: true });
  await fs.mkdir(path.join(managed, "Обо мне"), { recursive: true });
  await fs.writeFile(path.join(managed, "Карьера", "Критерии поиска.md"), "---\ntype: x\n---\n# Критерии\nТолько удалённо.", "utf8");
  await fs.writeFile(path.join(managed, "Карьера", "Трекер — AI.md"), "# Трекер\n| Acme.dev | открыто |", "utf8");
  await fs.writeFile(path.join(managed, "Карьера", "Заметка.md"), "не трекер", "utf8");
  await fs.writeFile(path.join(managed, "Обо мне", "Профиль.md"), "# Профиль\nСтудент в Сегеде.", "utf8");
  await fs.writeFile(path.join(managed, "Карьера", "Сканы", "2026-12-07.md"), "---\nnew: 1\n---\n## Новое — AI-работа\n### AI Intern — IPercept\n", "utf8");
  return managed;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const answer = `## Итог
Два новых варианта, первым подай Acme.

## Новое — AI-работа
### AI Engineer Intern — Acme
- Ссылка: https://example.com/a
- Подать до: 15 января 2027

## Новое — Research и программы
### Summer Research — Lab X
- Ссылка: https://example.com/b

## Перепроверка трекеров
- Acme.dev — открыто: страница на месте

НОВЫХ: 2`;

describe("opportunity scan", () => {
  it("reads criteria, profile, trackers and earlier finds, without frontmatter", async () => {
    const managed = await tempVault();
    const context = await readScanContext(managed);
    expect(context.criteria).toBe("# Критерии\nТолько удалённо.");
    expect(context.profile).toContain("Студент в Сегеде");
    expect(context.trackers.map((tracker) => tracker.name)).toEqual(["Трекер — AI"]);
    expect(context.surfaced).toEqual(["AI Intern — IPercept (2026-12-07)"]);
    const prompt = scanPrompt(context, new Date(2026, 11, 14, 9));
    expect(prompt).toContain("Сегодня 2026-12-14");
    expect(prompt).toContain("- AI Intern — IPercept (2026-12-07)");
    expect(prompt).toContain("| Acme.dev | открыто |");
  });

  it("parses the count and summary, and counts finds when the count line is missing", () => {
    const parsed = parseScan("```markdown\n" + answer + "\n```");
    expect(parsed.fresh).toBe(2);
    expect(parsed.summary).toBe("Два новых варианта, первым подай Acme.");
    expect(parsed.body).not.toContain("НОВЫХ");
    expect(parseScan(answer.replace("НОВЫХ: 2", "")).fresh).toBe(2);
  });

  it("writes the scan note and never overwrites one from the same day", async () => {
    const managed = await tempVault();
    const prompts: string[] = [];
    const run = async (prompt: string) => {
      prompts.push(prompt);
      return { ok: true, text: answer };
    };
    const now = new Date(2026, 11, 14, 9, 30);
    const first = await runOpportunityScan({ managedRoot: managed, workDir: path.join(managed, "..", "work"), now, run });
    const second = await runOpportunityScan({ managedRoot: managed, workDir: path.join(managed, "..", "work"), now, run });
    expect(first.rel).toBe("Карьера/Сканы/2026-12-14.md");
    expect(second.rel).toBe("Карьера/Сканы/2026-12-14 (2).md");
    const note = await fs.readFile(path.join(managed, first.rel), "utf8");
    expect(note).toMatch(/^---\ntype: opportunity-scan\ndate: 2026-12-14\nnew: 2\n---\n# Скан возможностей — 2026-12-14/);
    expect(note).toContain("[[Zaru AI/Карьера/Критерии поиска|критериям]]");
    expect(note).toContain("### AI Engineer Intern — Acme");
    // The second run already knows about the first run's finds.
    expect(prompts[1]).toContain("AI Engineer Intern — Acme (2026-12-14)");
  });

  it("fails without writing when the model gives nothing", async () => {
    const managed = await tempVault();
    await expect(
      runOpportunityScan({ managedRoot: managed, workDir: path.join(managed, "..", "work"), now: new Date(), run: async () => ({ ok: false, text: "", error: "limit" }) })
    ).rejects.toThrow("limit");
    expect(await fs.readdir(path.join(managed, "Карьера", "Сканы"))).toEqual(["2026-12-07.md"]);
  });

  it("is due on Monday from 9:00, once in five days", () => {
    const monday9 = new Date(2026, 11, 14, 9, 5);
    expect(scanDue(monday9, undefined)).toBe(true);
    expect(scanDue(new Date(2026, 11, 14, 8, 59), undefined)).toBe(false);
    expect(scanDue(new Date(2026, 11, 15, 10), undefined)).toBe(false);
    expect(scanDue(monday9, "2026-12-14")).toBe(false);
    expect(scanDue(monday9, "2026-12-11")).toBe(false);
    expect(scanDue(monday9, "2026-12-07")).toBe(true);
  });
});
