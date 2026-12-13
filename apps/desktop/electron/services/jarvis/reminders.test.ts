// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MAX_RINGS, ReminderBook, applyReminderTap, nextOccurrence, parseReminder, repeatLabel, ringText, whenLabel } from "./reminders.js";

// Tuesday 8 December 2026, 15:00 local time.
const NOW = new Date(2026, 11, 8, 15, 0);
const at = (text: string) => {
  const parsed = parseReminder(text, NOW);
  return parsed && { text: parsed.text, when: whenLabel(parsed.at, NOW), at: parsed.at };
};

describe("parseReminder", () => {
  it("understands relative times", () => {
    expect(at("напомни через 20 минут позвонить маме")).toMatchObject({ text: "Позвонить маме", when: "сегодня в 15:20" });
    expect(at("Напомни мне через пять минут выключить плиту")).toMatchObject({ text: "Выключить плиту", when: "сегодня в 15:05" });
    expect(at("напомни через час про созвон")).toMatchObject({ text: "Созвон", when: "сегодня в 16:00" });
    expect(at("напомни через полчаса выпить воды")!.when).toBe("сегодня в 15:30");
    expect(at("напомни через полтора часа забрать посылку")!.when).toBe("сегодня в 16:30");
    expect(at("напомни через 3 дня оплатить интернет")!.when).toBe("11.12 в 15:00");
  });

  it("understands clock times and days", () => {
    expect(at("напомни завтра в 10 про встречу")).toMatchObject({ text: "Встречу", when: "завтра в 10:00" });
    expect(at("напомни в 18:30 сходить в зал")).toMatchObject({ text: "Сходить в зал", when: "сегодня в 18:30" });
    expect(at("напомни в 9 вечера позвонить папе")!.when).toBe("сегодня в 21:00");
    expect(at("напомни в 9 утра купить хлеб")!.when).toBe("завтра в 09:00");
    // "в 9" at 15:00 without a part of day: the evening is closer.
    expect(at("напомни в 9 проверить почту")!.when).toBe("сегодня в 21:00");
    expect(at("напомни позвонить врачу завтра")).toMatchObject({ text: "Позвонить врачу", when: "завтра в 09:00" });
    expect(at("напомни послезавтра вечером про дедлайн")!.when).toBe("послезавтра в 19:00");
    expect(at("зару, напомни что нужно сдать отчёт в 17:45")).toMatchObject({ text: "Нужно сдать отчёт", when: "сегодня в 17:45" });
  });

  it("leaves everything else to the chat", () => {
    expect(parseReminder("напомни, что мы обсуждали вчера", NOW)).toBeUndefined();
    expect(parseReminder("через 20 минут позвонить маме", NOW)).toBeUndefined();
    expect(parseReminder("напомни через 20 минут", NOW)).toBeUndefined();
    expect(parseReminder("напомни в 25:00 поесть", NOW)).toBeUndefined();
  });
});

describe("repeating reminders", () => {
  const rep = (text: string) => {
    const parsed = parseReminder(text, NOW)!;
    return { text: parsed.text, every: repeatLabel(parsed.repeat!), first: whenLabel(parsed.at, NOW) };
  };

  it("understands days, weekdays and intervals", () => {
    expect(rep("напоминай каждый день в 8 выпить витамины")).toEqual({ text: "Выпить витамины", every: "каждый день в 08:00", first: "завтра в 08:00" });
    expect(rep("напоминай каждый вечер полить цветы")).toMatchObject({ every: "каждый день в 21:00", first: "сегодня в 21:00" });
    expect(rep("напоминай по будням в 9:30 про стендап")).toMatchObject({ text: "Стендап", every: "по будням в 09:30", first: "завтра в 09:30" });
    expect(rep("напомни по выходным в 11 позвонить бабушке")).toMatchObject({ every: "по выходным в 11:00", first: "12.12 в 11:00" });
    expect(rep("напоминай по понедельникам и средам в 10 оплатить счета")).toMatchObject({
      text: "Оплатить счета",
      every: "по пн, ср в 10:00",
      first: "завтра в 10:00"
    });
    expect(rep("напоминай каждый понедельник в 7 вечера про спортзал")).toMatchObject({ every: "по пн в 19:00", first: "14.12 в 19:00" });
    expect(rep("напоминай каждые 2 часа вставать размяться")).toMatchObject({ text: "Вставать размяться", every: "каждые 2 ч с 09:00 до 21:00", first: "сегодня в 17:00" });
    expect(rep("напоминай каждые 30 минут с 10 до 18 пить воду")).toMatchObject({ every: "каждые 30 мин с 10:00 до 18:00", first: "сегодня в 15:30" });
    expect(rep("напоминай каждый час проверять почту")).toMatchObject({ every: "каждые 1 ч с 09:00 до 21:00" });
  });

  it("finds the next time, keeping intervals inside their window", () => {
    const window = { every: "interval" as const, minutes: 120, from: 9 * 60, to: 21 * 60 };
    expect(whenLabel(nextOccurrence(window, new Date(2026, 11, 8, 20, 0)), NOW)).toBe("завтра в 09:00");
    expect(whenLabel(nextOccurrence(window, new Date(2026, 11, 8, 6, 0)), NOW)).toBe("сегодня в 09:00");
    const weekly = { every: "week" as const, days: [1, 3], time: 10 * 60 };
    expect(whenLabel(nextOccurrence(weekly, new Date(2026, 11, 9, 10, 0)), NOW)).toBe("14.12 в 10:00");
  });
});

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("ReminderBook", () => {
  it("rings when due, again every few minutes, and stops on «Принял» or after the last ring", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-rem-"));
    roots.push(root);
    const book = new ReminderBook(root);
    const first = await book.add("Позвонить маме", new Date(NOW.getTime() + 20 * 60_000), NOW);
    const second = await book.add("Выпить воды", new Date(NOW.getTime() + 60_000), NOW);
    expect(await book.due(NOW)).toEqual([]);
    expect((await book.active()).map((item) => item.text)).toEqual(["Выпить воды", "Позвонить маме"]);

    let clock = new Date(NOW.getTime() + 21 * 60_000);
    expect((await book.due(clock)).map((item) => item.id).sort()).toEqual([first.id, second.id].sort());
    expect(ringText((await book.due(clock)).find((item) => item.id === first.id)!, clock)).toBe(
      "⏰ Напоминание: Позвонить маме"
    );
    await book.rang(first.id, clock);
    await book.rang(second.id, clock);
    expect(await book.due(new Date(clock.getTime() + 60_000))).toEqual([]);

    await book.done(second.id);
    for (let ring = 1; ring < MAX_RINGS; ring += 1) {
      clock = new Date(clock.getTime() + 5 * 60_000);
      expect((await book.due(clock)).map((item) => item.id)).toEqual([first.id]);
      expect(ringText((await book.due(clock))[0]!, clock)).toContain("ещё раз");
      await book.rang(first.id, clock);
    }
    expect(await book.active()).toEqual([]);
    expect(await book.done(first.id)).toBeUndefined();
  });

  it("snoozes and says when a ring is late", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-rem-"));
    roots.push(root);
    const book = new ReminderBook(root);
    const item = await book.add("Созвон", new Date(NOW.getTime() + 60_000), NOW);
    const late = new Date(NOW.getTime() + 60 * 60_000);
    expect(ringText((await book.due(late))[0]!, late)).toBe("⏰ Напоминание: Созвон — было на сегодня в 15:01");
    await book.rang(item.id, late);
    await book.snooze(item.id, late);
    expect(await book.due(new Date(late.getTime() + 9 * 60_000))).toEqual([]);
    expect((await book.due(new Date(late.getTime() + 10 * 60_000)))[0]).toMatchObject({ rings: 0, status: "pending" });
  });

  it("applies each Telegram tap once, even when it is delivered twice", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-rem-"));
    roots.push(root);
    const book = new ReminderBook(root);
    const item = await book.add("Созвон", new Date(NOW.getTime() + 60_000), NOW);
    const later = new Date(NOW.getTime() + 2 * 60_000);
    await book.rang(item.id, later);
    const tap = { callbackId: "cb-1", reminderId: item.id, action: "snooze" as const };
    expect(await applyReminderTap(book, tap, later)).toBe("Напомню через 10 минут");
    // Zaru reads the same tap after the launchd runner did: the snooze is not pushed again.
    expect(await applyReminderTap(book, tap, new Date(later.getTime() + 5 * 60_000))).toBe("Уже учтено");
    expect((await book.active())[0]!.at).toBe(new Date(later.getTime() + 10 * 60_000).toISOString());
    expect(await applyReminderTap(book, { callbackId: "cb-2", reminderId: item.id, action: "done" }, later)).toBe("Принято");
    expect(await book.active()).toEqual([]);
  });

  it("moves a repeating reminder on after «Принял» or its last ring, and cancels it for good", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-rem-"));
    roots.push(root);
    const book = new ReminderBook(root);
    const parsed = parseReminder("напоминай каждый день в 8 выпить витамины", NOW)!;
    const item = await book.add(parsed.text, parsed.at, NOW, { repeat: parsed.repeat! });
    const morning = new Date(2026, 11, 9, 8, 0);
    expect((await book.due(morning)).map((due) => due.id)).toEqual([item.id]);
    await book.rang(item.id, morning);
    expect(await applyReminderTap(book, { callbackId: "t1", reminderId: item.id, action: "done" }, morning)).toBe(
      "Принято, до следующего раза"
    );
    let [next] = await book.active();
    expect(next).toMatchObject({ status: "pending", rings: 0, at: new Date(2026, 11, 10, 8, 0).toISOString() });

    // Nobody answers: after the last ring it still comes back the next day.
    let clock = new Date(2026, 11, 10, 8, 0);
    for (let ring = 0; ring < MAX_RINGS; ring += 1) {
      await book.rang(item.id, clock);
      clock = new Date(clock.getTime() + 5 * 60_000);
    }
    [next] = await book.active();
    expect(next!.at).toBe(new Date(2026, 11, 11, 8, 0).toISOString());

    await book.done(item.id);
    expect(await book.active()).toEqual([]);
  });

  it("keeps calendar reminders in step with the calendar", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-rem-"));
    roots.push(root);
    const book = new ReminderBook(root);
    const meeting = { source: "calendar:e1@16:00", text: "Через 15 минут: Созвон", at: new Date(2026, 11, 8, 15, 45) };
    const past = { source: "calendar:e0@15:00", text: "Через 15 минут: Обед", at: new Date(2026, 11, 8, 14, 45) };
    expect(await book.syncSource("calendar:", [meeting, past], NOW)).toBe(1);
    expect(await book.syncSource("calendar:", [meeting], NOW)).toBe(0);
    // The meeting moved to 17:00: the old reminder goes, the new one comes.
    const moved = { ...meeting, source: "calendar:e1@17:00", at: new Date(2026, 11, 8, 16, 45) };
    expect(await book.syncSource("calendar:", [moved], NOW)).toBe(1);
    expect((await book.active()).map((item) => item.source)).toEqual(["calendar:e1@17:00"]);
  });
});
