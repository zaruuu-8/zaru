// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { JarvisVault, slugify, upsertSection } from "./jarvisVault.js";
import { buildClaudeNightArgs, latestNightRun, nightReportText, runNightShift } from "./nightShift.js";
import { buildMorningBrief, buildEveningPrompt, parseNightTaskCommand } from "./briefs.js";
import { composeMorningBrief, morningDelivered } from "./morningBrief.js";
import { composeEveningPrompt, eveningAwaiting, markEveningAsked, markEveningDone } from "./eveningReview.js";
import { buildPlist, MORNING_AGENT_LABEL, WEEKLY_AGENT_LABEL } from "./nightSchedule.js";
import { composeWeeklyPrompt, markWeeklyAsked, markWeeklyDone, weeklyQuestion } from "./weeklyReview.js";
import { parseWeeklyReply } from "./briefs.js";
import { weekKey } from "./jarvisVault.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempVault() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-jarvis-"));
  roots.push(root);
  return { root, vault: new JarvisVault(path.join(root, "vault", "Zaru AI")), work: path.join(root, "night") };
}

describe("Jarvis vault files", () => {
  it("keeps a night queue the user can edit in Obsidian", async () => {
    const { vault, root } = await tempVault();
    await vault.addNightTasks(["Найди 5 идей для рилс — про сессию", "  ", "Draft a weekly plan"]);
    expect(await vault.pendingNightTasks()).toEqual([
      "Найди 5 идей для рилс — про сессию",
      "Draft a weekly plan"
    ]);
    await vault.markNightTask("Найди 5 идей для рилс — про сессию", "done", "[[Reports/x|отчёт]]");
    expect(await vault.pendingNightTasks()).toEqual(["Draft a weekly plan"]);
    const queue = await vault.readNightQueue();
    expect(queue[0]).toEqual({ text: "Найди 5 идей для рилс — про сессию", status: "done" });
    const file = await fs.readFile(path.join(root, "vault", "Zaru AI", "Night Queue.md"), "utf8");
    expect(file).toContain("# Night Queue");
    expect(file).toContain("- [x] Найди 5 идей для рилс — про сессию · 🌙 [[Reports/x|отчёт]]");
  });

  it("updates one daily note in place instead of creating copies", async () => {
    const { vault } = await tempVault();
    await vault.upsertDailySection("2026-11-28", "Утренний бриф", "Первая версия");
    await vault.upsertDailySection("2026-11-28", "Вечер", "- [x] Сдать курсовую\n- [ ] Спортзал");
    await vault.upsertDailySection("2026-11-28", "Утренний бриф", "Вторая версия");
    const note = await vault.readDaily("2026-11-28");
    expect(note.match(/## Утренний бриф/g)).toHaveLength(1);
    expect(note).toContain("Вторая версия");
    expect(note).not.toContain("Первая версия");
    expect(note.indexOf("## Утренний бриф")).toBeLessThan(note.indexOf("## Вечер"));
    expect(await vault.dayChecklist("2026-11-28")).toEqual({
      done: ["Сдать курсовую"],
      open: ["Спортзал"]
    });
  });

  it("refuses paths that leave the managed folder", async () => {
    const { vault } = await tempVault();
    await expect(vault.writeReport("../../..", "evil", "x")).rejects.toThrow(/escapes/);
  });

  it("makes readable slugs and replaces only the named section", () => {
    expect(slugify("Найди 5 идей для Reels!")).toBe("найди-5-идей-для-reels");
    expect(upsertSection("# Day\n\n## A\n\nold\n\n## B\n\nkeep\n", "A", "new")).toBe(
      "# Day\n\n## A\n\nnew\n\n## B\n\nkeep\n"
    );
  });
});

describe("night shift", () => {
  it("runs pending tasks within limits, writes reports and marks the queue", async () => {
    const { vault, work } = await tempVault();
    await vault.addNightTasks(["Task one", "Task two", "Task three"]);
    const seen: string[] = [];
    const run = await runNightShift({
      vault,
      workRoot: work,
      claudeBinary: "/bin/false",
      model: "sonnet",
      limits: { maxTasks: 2, maxTurns: 10, taskTimeoutMs: 60_000 },
      now: () => new Date(2026, 10, 29, 3, 0),
      runTask: async (input) => {
        seen.push(input.task);
        if (input.task === "Task two") return { ok: false, text: "", error: "hit the 10-turn limit", durationMs: 5 };
        await fs.writeFile(path.join(input.workspace, "ideas.md"), "# Ideas\n");
        return { ok: true, text: "**Wrote 5 ideas.**\n\nDetails…", costUsd: 0.12, turns: 4, durationMs: 10 };
      }
    });
    expect(seen).toEqual(["Task one", "Task two"]);
    expect(run.skipped).toBe(1);
    expect(run.totalCostUsd).toBeCloseTo(0.12);
    expect(run.results.map((result) => [result.status, result.summary])).toEqual([
      ["done", "Wrote 5 ideas."],
      ["failed", "Failed: hit the 10-turn limit"]
    ]);
    expect(await vault.pendingNightTasks()).toEqual(["Task three"]);
    const report = await fs.readFile(path.join(vault.rootPath, run.results[0]!.report), "utf8");
    expect(report).toContain("status: done");
    expect(report).toContain("[[Reports/2026-11-29/task-one/ideas.md]]");
    expect(await latestNightRun(work, "2026-11-28")).toMatchObject({ day: "2026-11-29" });
    expect(await latestNightRun(work, "2026-11-30")).toBeUndefined();
  });

  it("never lets a night task use the shell", () => {
    const args = buildClaudeNightArgs("sonnet", 30);
    expect(args[args.indexOf("--disallowedTools") + 1]).toBe("Bash");
    expect(args).toContain("acceptEdits");
    expect(args.slice(args.indexOf("--allowedTools"))).not.toContain("Write");
  });
});

describe("briefs", () => {
  it("summarises the night and the day ahead for the morning", () => {
    const text = buildMorningBrief({
      now: new Date(2026, 10, 29, 8, 30),
      run: {
        day: "2026-11-29",
        startedAt: "",
        finishedAt: "",
        skipped: 1,
        totalCostUsd: 0.3,
        results: [
          { task: "A", status: "done", summary: "Wrote 5 ideas.", report: "r", durationMs: 1 },
          { task: "B", status: "failed", summary: "Failed: limit", report: "r", durationMs: 1 }
        ]
      },
      events: [
        {
          id: "1",
          title: "Пара",
          calendar: "",
          startAt: new Date(2026, 10, 29, 10, 0).toISOString(),
          endAt: new Date(2026, 10, 29, 11, 0).toISOString(),
          allDay: false
        }
      ],
      openTasks: ["Спортзал"]
    });
    expect(text).toMatch(/^Доброе утро\./);
    expect(text).toContain("За ночь выполнено 1 из 2");
    expect(text).toContain("Wrote 5 ideas.");
    expect(text).toContain("Не получилось: B");
    expect(text).toContain("1 задача ждёт следующей ночи");
    expect(text).toContain("«Пара» в 10:00");
  });

  it("recognises 'put on the night' commands", () => {
    expect(parseNightTaskCommand("Поставь на ночь: найди идеи для рилс")).toBe("найди идеи для рилс");
    expect(parseNightTaskCommand("на ночь задача сделать карусель")).toBe("сделать карусель");
    expect(parseNightTaskCommand("Night task: draft the weekly plan")).toBe("draft the weekly plan");
    expect(parseNightTaskCommand("что на ночь почитать?")).toBeUndefined();
  });

  it("asks the evening question with plan versus fact", () => {
    const text = buildEveningPrompt({
      now: new Date(2026, 10, 28, 21, 0),
      done: ["Сдать курсовую"],
      open: ["Спортзал"],
      nightDone: 2,
      queued: 1
    });
    expect(text).toContain("Добрый вечер");
    expect(text).toContain("Сделано: Сдать курсовую");
    expect(text).toContain("Не закрыто: Спортзал");
    expect(text).toContain("Что поставить на ночь");
  });
});

describe("nightReportText", () => {
  const base = { day: "2026-12-08", startedAt: "", finishedAt: "", totalCostUsd: 0 };
  it("stays silent for an empty queue", () => {
    expect(nightReportText({ ...base, results: [], skipped: 0 })).toBeUndefined();
  });
  it("lists each task with its outcome", () => {
    const text = nightReportText({
      ...base,
      skipped: 2,
      results: [
        { task: "разобрать рилсы", status: "done", summary: "3 идеи" },
        { task: "собрать отчёт", status: "failed", summary: "timeout" }
      ]
    } as never)!;
    expect(text).toContain("1/2 готово, 2 осталось");
    expect(text).toContain("✓ разобрать рилсы: 3 идеи");
    expect(text).toContain("✗ собрать отчёт: timeout");
  });
});

describe("morning brief schedule", () => {
  it("writes the brief to the daily note once per day", async () => {
    const { vault, work } = await tempVault();
    const now = new Date(2026, 11, 8, 8, 0);
    expect(await morningDelivered(work, "2026-12-08")).toBe(false);
    const text = await composeMorningBrief({ vault, workRoot: work, now, events: [] });
    expect(text).toContain("Ночью задач не было.");
    expect(await morningDelivered(work, "2026-12-08")).toBe(true);
  });

  it("builds a launchd agent for the brief with its own label, time and mode", () => {
    const plist = buildPlist({
      label: MORNING_AGENT_LABEL,
      hour: 7,
      minute: 30,
      electronBinary: "/A/Electron",
      runnerScript: "/A/runNight.js",
      userData: "/U",
      extraArgs: ["--morning"]
    });
    expect(plist).toContain(`<string>${MORNING_AGENT_LABEL}</string>`);
    expect(plist).toContain("<string>--morning</string>");
    expect(plist).toMatch(/<key>Hour<\/key>\s*<integer>7<\/integer>\s*<key>Minute<\/key>\s*<integer>30<\/integer>/);
    expect(plist).toContain(`/U/night/${MORNING_AGENT_LABEL}.log`);
  });
});

describe("evening review via Telegram", () => {
  it("waits for the answer after the question, until it is saved or too late", async () => {
    const { vault, work } = await tempVault();
    const asked = new Date(2026, 11, 8, 21, 0);
    expect(await composeEveningPrompt({ vault, workRoot: work, now: asked })).toContain("Что поставить на ночь?");
    expect(await eveningAwaiting(work, asked)).toBeUndefined();
    await markEveningAsked(work, asked);
    // An answer after midnight still belongs to the day the question was asked.
    expect(await eveningAwaiting(work, new Date(2026, 11, 9, 0, 30))).toBe("2026-12-08");
    expect(await eveningAwaiting(work, new Date(2026, 11, 9, 6, 0))).toBeUndefined();
    await markEveningDone(work, "2026-12-08");
    expect(await eveningAwaiting(work, new Date(2026, 11, 8, 21, 5))).toBeUndefined();
  });
});

describe("weekly review via Telegram", () => {
  it("numbers ISO weeks from Monday", () => {
    expect(weekKey(new Date(2026, 11, 13))).toBe("2026-W50"); // Sunday
    expect(weekKey(new Date(2026, 11, 7))).toBe("2026-W50"); // Monday
    expect(weekKey(new Date(2026, 11, 6))).toBe("2026-W49");
    expect(weekKey(new Date(2027, 0, 1))).toBe("2026-W53");
  });

  it("sums up the week from daily notes and night runs and writes the weekly note", async () => {
    const { vault, root, work } = await tempVault();
    const sunday = new Date(2026, 11, 13, 20, 0);
    await vault.upsertDailySection("2026-12-08", "План", "- [x] Снять рилс\n- [ ] Написать сценарий");
    await vault.upsertDailySection("2026-12-10", "План", "- [x] Написать сценарий\n- [ ] Позвонить в банк");
    await vault.upsertDailySection("2026-12-10", "Вечер", "Нормально.");
    await vault.upsertDailySection("2026-12-01", "План", "- [x] Старое дело");
    await fs.mkdir(work, { recursive: true });
    await fs.writeFile(
      path.join(work, "run-2026-12-09.json"),
      JSON.stringify({ startedAt: "", finishedAt: "", skipped: 0, totalCostUsd: 0, results: [
        { task: "a", status: "done", summary: "", report: "" },
        { task: "b", status: "failed", summary: "", report: "" }
      ] })
    );
    await vault.addNightTasks(["Собрать идеи"]);
    const { text, week } = await composeWeeklyPrompt({ vault, workRoot: work, now: sunday });
    expect(week).toBe("2026-W50");
    expect(text).toContain("7–13 декабря");
    expect(text).toContain("Сделано 2: Снять рилс, Написать сценарий.");
    expect(text).toContain("Не закрыто 1: Позвонить в банк.");
    expect(text).not.toContain("Старое дело");
    expect(text).toContain("Ночная смена: 1 из 2 за 1 ночь.");
    expect(text).toContain("Итоги дня подведены в 1 из 7 дней.");
    expect(text).toContain("В ночной очереди 1 задача.");
    const note = await fs.readFile(path.join(root, "vault", "Zaru AI", "Weekly", "2026-W50.md"), "utf8");
    expect(note).toContain("## Итоги");
    expect(note).toContain("- [ ] Позвонить в банк");
  });

  it("waits for the answer until the next morning, and the later question wins", async () => {
    const { work } = await tempVault();
    const asked = new Date(2026, 11, 13, 20, 0);
    await markWeeklyAsked(work, "2026-W50", asked);
    expect((await weeklyQuestion(work, new Date(2026, 11, 14, 7, 0)))?.key).toBe("2026-W50");
    expect(await weeklyQuestion(work, new Date(2026, 11, 14, 8, 30))).toBeUndefined();
    await markWeeklyDone(work, "2026-W50");
    expect(await weeklyQuestion(work, new Date(2026, 11, 13, 20, 5))).toBeUndefined();
  });

  it("reads goals and night tasks from the answer", () => {
    expect(
      parseWeeklyReply('ok {"goals": ["a", "b", "c", "d"], "night_tasks": ["x"], "note": " n "}')
    ).toEqual({ goals: ["a", "b", "c"], nightTasks: ["x"], note: "n" });
  });

  it("schedules the weekly agent on its weekday", () => {
    const plist = buildPlist({
      label: WEEKLY_AGENT_LABEL,
      hour: 20,
      weekday: 0,
      electronBinary: "/A/Electron",
      runnerScript: "/A/runNight.js",
      userData: "/U",
      extraArgs: ["--weekly"]
    });
    expect(plist).toMatch(/<key>Weekday<\/key>\s*<integer>0<\/integer>/);
    expect(plist).toContain("<string>--weekly</string>");
    expect(buildPlist({ hour: 3, electronBinary: "e", runnerScript: "r", userData: "/U" })).not.toContain("Weekday");
  });

  it("runs the reminders agent every minute instead of at a time", () => {
    const plist = buildPlist({
      label: "ai.zaru.reminders",
      hour: 0,
      intervalSec: 60,
      electronBinary: "/A/Electron",
      runnerScript: "/A/runNight.js",
      userData: "/U",
      extraArgs: ["--reminders"]
    });
    expect(plist).toMatch(/<key>StartInterval<\/key>\s*<integer>60<\/integer>/);
    expect(plist).not.toContain("StartCalendarInterval");
    expect(plist).toContain("<string>--reminders</string>");
  });
});
