// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Conversation } from "@zaru/shared";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob, EngineResult } from "../engines/types.js";
import { ProjectArchive } from "../projects/projectArchive.js";
import { applyAutoAction, catchUpAutoMemory, dayMessages, readReport, redactSecrets, reportText } from "./autoMemory.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

function message(text: string, at: Date, role: "user" | "assistant" = "user") {
  return { id: `${at.getTime()}-${role}`, conversationId: "c", role, content: [{ type: "text", text }], createdAt: at.toISOString(), status: "completed" };
}

function conversations(): Conversation[] {
  const day = (h: number, m = 0) => new Date(2026, 11, 8, h, m);
  return [
    {
      id: "c1",
      title: "Telegram",
      createdAt: day(9).toISOString(),
      updatedAt: day(9).toISOString(),
      messages: [
        message("Короче, решил что Кофейню открываем в марте, аренду нашёл за 80к", day(9)),
        message("Хорошо, записал.", day(9, 1), "assistant"),
        message("Пароль от вайфая qwerty123, токен 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw", day(10)),
        message("У меня опять болит спина, записался к врачу на пятницу", day(11)),
        message("запомни: это уже сохранено явно", day(12)),
        message("сообщение за другой день", new Date(2026, 11, 7, 12))
      ]
    } as unknown as Conversation
  ];
}

describe("auto-memory", () => {
  it("hides secrets before anything leaves the Mac", () => {
    expect(redactSecrets("пароль от вайфая qwerty123")).toBe("пароль от вайфая [скрыто]");
    expect(redactSecrets("token: abc")).toBe("token: [скрыто]");
    expect(redactSecrets("карта 4276 1234 5678 9012")).toBe("карта [скрыто]");
    expect(redactSecrets("ключевой момент: токены закончились, код проекта на TypeScript")).toBe(
      "ключевой момент: токены закончились, код проекта на TypeScript"
    );
  });

  it("takes only the user's words of that day, skipping explicit captures", () => {
    const lines = dayMessages(conversations(), "2026-12-08");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("[09:00, Telegram] Короче, решил что Кофейню открываем в марте, аренду нашёл за 80к");
    expect(lines[1]).not.toContain("qwerty123");
    expect(lines[1]).not.toContain("AAHdq");
    expect(lines.join("\n")).not.toContain("Хорошо, записал");
  });

  it("files a day: project items into the card, the rest into Автопамять, personal ones wait", async () => {
    const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-auto-")));
    roots.push(base);
    const managedRoot = path.join(base, "Vault", "Zaru AI");
    const archive = new ProjectArchive(managedRoot);
    await archive.save({ name: "Кофейня", area: "side", status: "active", summary: "", aliases: [], folders: [], links: [], tags: [] });
    const jobs: EngineJob[] = [];
    const claude: EngineAdapter = {
      id: "claude",
      label: "fake",
      detect: async () => ({ id: "claude", label: "Claude", installed: true, signedIn: true, detail: "" }),
      run: async (job): Promise<EngineResult> => {
        jobs.push(job);
        return {
          ok: true,
          durationMs: 1,
          text: JSON.stringify({
            items: [
              { text: "Решил открыть кофейню в марте", kind: "decision", project: "Кофейня", sensitive: false },
              { text: "Аренда помещения 80 тыс. в месяц", kind: "fact", project: null, sensitive: false },
              { text: "Болит спина, запись к врачу в пятницу", kind: "plan", project: null, sensitive: true }
            ]
          })
        };
      }
    };
    const deps = {
      conversations: async () => conversations(),
      hub: new EngineHub(async () => undefined, [claude]),
      archive,
      managedRoot,
      workRoot: path.join(base, "night"),
      scratch: path.join(base, "scratch"),
      now: () => new Date(2026, 11, 9, 3)
    };
    const reports = await catchUpAutoMemory(deps);
    // Three days looked at; the 6th had no messages, so no model call for it.
    expect(reports.map((report) => report.day)).toEqual(["2026-12-06", "2026-12-07", "2026-12-08"]);
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.access).toBe("none");
    expect(jobs[1]!.prompt).toContain("Проекты: Кофейня");

    const card = await archive.read((await archive.find("Кофейня"))!.slug);
    expect(card!.sections.get("Решения")).toContain("Решил открыть кофейню в марте _(автопамять)_");
    const dayFile = await fs.readFile(path.join(managedRoot, "Автопамять", "2026-12-08.md"), "utf8");
    expect(dayFile).toContain("type: auto-memory");
    expect(dayFile).toContain("## Факты\n\n- Аренда помещения 80 тыс. в месяц");
    expect(dayFile).not.toContain("спина");

    // Again: days are done, no new calls.
    expect(await catchUpAutoMemory(deps)).toEqual([]);
    expect(jobs).toHaveLength(2);

    const report = await readReport(deps.workRoot);
    const text = reportText(report);
    expect(text).toContain("1. Решил открыть кофейню в марте → Кофейня → Решения");
    expect(text).toContain("3. Болит спина");

    expect(await applyAutoAction("forget", [2], deps)).toBe("Забыл: Аренда помещения 80 тыс. в месяц.");
    expect(await fs.readFile(path.join(managedRoot, "Автопамять", "2026-12-08.md"), "utf8")).not.toContain("Аренда");
    expect(await applyAutoAction("forget", [1], deps)).toContain("Забыл");
    expect((await archive.read((await archive.find("Кофейня"))!.slug))!.sections.get("Решения")).not.toContain("марте");
    expect(await applyAutoAction("save", [3], deps)).toContain("Записал");
    expect(await fs.readFile(path.join(managedRoot, "Автопамять", "2026-12-08.md"), "utf8")).toContain("Болит спина");
  });
});
