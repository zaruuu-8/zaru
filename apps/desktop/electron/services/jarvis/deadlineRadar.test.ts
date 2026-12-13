import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DeadlineRadar, extractDeadlines, parseDeadlineCommand, radarWarning } from "./deadlineRadar.js";

const now = new Date(2026, 11, 12, 9, 0);
const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

describe("deadline radar", () => {
  it("finds deadline dates and skips log dates, prices and done tasks", () => {
    const found = extractDeadlines(
      [
        "- Сдать презентацию до 15 декабря",
        "- Дедлайн по гранту: 03.01",
        "- deadline Jan 20 for the portfolio",
        "- 10 декабря обновил лендинг",
        "- рынок 20 декабря был слабый",
        "- бюджет до 1.5 млн",
        "- [x] сдать отчёт до 14.12",
        "- подача заявки к 2027-02-01"
      ].join("\n"),
      now
    );
    expect(found.map((item) => item.due)).toEqual(["2026-12-15", "2027-01-03", "2027-01-20", "2027-02-01"]);
    expect(found[0]!.text).toBe("Сдать презентацию до 15 декабря");
  });

  it("parses «дедлайн …» commands", () => {
    expect(parseDeadlineCommand("дедлайн Nova Studio презентация 20 декабря", now)).toEqual({ text: "Nova Studio презентация", due: "2026-12-20" });
    expect(parseDeadlineCommand("дедлайн завтра сдать курсовую", now)).toEqual({ text: "сдать курсовую", due: "2026-12-13" });
    expect(parseDeadlineCommand("дедлайн без даты", now)).toBeUndefined();
  });

  it("scans cards and notes, flags quiet projects and warns about close ones", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "zaru-radar-"));
    dirs.push(dir);
    const radar = new DeadlineRadar(dir);
    await radar.add("Курсовая", "2026-12-13");
    const items = await radar.scan(
      {
        cards: async () => [
          {
            name: "Nova Studio",
            path: "Zaru AI/Projects/Nova Studio.md",
            updated: "2026-12-01T10:00:00.000Z",
            sections: new Map([
              ["Следующие шаги", "- Показать дизайн клиенту до 14 декабря"],
              ["Что нового", "- дедлайн 13.12 перенесли"]
            ])
          }
        ],
        notes: async () => [{ path: "Inbox/grant.md", text: "Срок подачи гранта до 10 января\nДедлайн курсовая 13.12" }]
      },
      now
    );
    expect(items.map((item) => [item.due, item.from, item.days])).toEqual([
      ["2026-12-13", "grant", 1],
      ["2026-12-13", "вручную", 1],
      ["2026-12-14", "Nova Studio", 2],
      ["2027-01-10", "grant", 29]
    ]);
    expect(items[2]!.quietDays).toBe(11);
    const warning = radarWarning(items)!;
    expect(warning).toContain("послезавтра: Показать дизайн клиенту до 14 декабря [Nova Studio] — по проекту тишина 11 дн.");
    expect(warning).not.toContain("гранта");
    expect((await radar.remove("курсов")).length).toBe(1);
  });
});
