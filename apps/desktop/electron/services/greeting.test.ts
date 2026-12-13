import { describe, expect, it } from "vitest";
import { buildGreeting, plural, timeOfDayGreeting } from "./greeting.js";
import { parseVoices } from "./speechService.js";

const at = (hours: number, minutes = 0) => new Date(2026, 10, 28, hours, minutes);
const event = (title: string, hours: number, allDay = false) => ({
  id: title,
  title,
  calendar: "Home",
  startAt: at(hours).toISOString(),
  endAt: at(hours + 1).toISOString(),
  allDay
});
const base = {
  brainReady: true,
  brainLabel: "Claude Code",
  codexWaitingForApproval: 0,
  codexRunning: 0
};

describe("greeting", () => {
  it("picks the greeting by time of day", () => {
    expect(timeOfDayGreeting(at(7))).toBe("Доброе утро");
    expect(timeOfDayGreeting(at(13))).toBe("Добрый день");
    expect(timeOfDayGreeting(at(20))).toBe("Добрый вечер");
    expect(timeOfDayGreeting(at(2))).toBe("Доброй ночи");
  });

  it("declines Russian nouns", () => {
    const forms: [string, string, string] = ["событие", "события", "событий"];
    expect([1, 2, 5, 11, 21, 22, 25].map((count) => plural(count, forms))).toEqual([
      "событие",
      "события",
      "событий",
      "событий",
      "событие",
      "события",
      "событий"
    ]);
  });

  it("names the next timed event and what waits for the user", () => {
    const text = buildGreeting({
      ...base,
      now: at(17, 30),
      events: [event("Пара", 10), event("День рождения", 0, true), event("Созвон", 19)],
      codexWaitingForApproval: 1
    });
    expect(text).toMatch(/^Добрый день\. Готов к вашим заданиям\./);
    expect(text).toContain("3 события, ближайшее — «Созвон» в 19:00");
    expect(text).toContain("1 задача ждёт вашего одобрения");
  });

  it("stays short when the calendar is unavailable and warns about the brain", () => {
    const text = buildGreeting({ ...base, now: at(9), brainReady: false });
    expect(text).not.toContain("календар");
    expect(text).toContain("Claude Code сейчас недоступен");
  });

  it("reports an empty day and no more meetings", () => {
    expect(buildGreeting({ ...base, now: at(9), events: [] })).toContain("пусто");
    expect(buildGreeting({ ...base, now: at(22), events: [event("Пара", 10)] })).toContain(
      "больше встреч сегодня нет"
    );
  });
});

describe("system voices", () => {
  it("parses `say -v ?` output", () => {
    const voices = parseVoices(
      [
        "Milena              ru_RU    # Здравствуйте! Меня зовут Милена.",
        "Eddy (English (US)) en_US    # Hello! My name is Eddy.",
        "garbage line"
      ].join("\n")
    );
    expect(voices).toEqual([
      { name: "Milena", locale: "ru_RU" },
      { name: "Eddy (English (US))", locale: "en_US" }
    ]);
  });
});
