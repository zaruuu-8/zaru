// @vitest-environment node
import { describe, expect, it } from "vitest";
import { cardinalGenRu, cardinalRu, ordinalRu, speakNumbersRu } from "./speechNumbersRu.js";

describe("Russian numbers for the voice", () => {
  it("spells cardinals and ordinals", () => {
    expect(cardinalRu(21)).toBe("двадцать один");
    expect(cardinalRu(2, "f")).toBe("две");
    expect(cardinalRu(2026)).toBe("две тысячи двадцать шесть");
    expect(cardinalRu(1_000_001)).toBe("один миллион один");
    expect(cardinalGenRu(13)).toBe("тринадцати");
    expect(cardinalGenRu(245)).toBe("двухсот сорока пяти");
    expect(ordinalRu(8)).toBe("восьмое");
    expect(ordinalRu(3, "gen")).toBe("третьего");
    expect(ordinalRu(21, "dat")).toBe("двадцать первому");
    expect(ordinalRu(30)).toBe("тридцатое");
    expect(ordinalRu(2026, "gen")).toBe("две тысячи двадцать шестого");
    expect(ordinalRu(2000, "prep")).toBe("двухтысячном");
  });

  it("reads dates the way people say them", () => {
    expect(speakNumbersRu("Сегодня 8 декабря.")).toBe("Сегодня восьмое декабря.");
    expect(speakNumbersRu("Встреча до 13 декабря, отчёт к 1 января.")).toBe(
      "Встреча до тринадцатого декабря, отчёт к первому января."
    );
    expect(speakNumbersRu("Итоги недели, 7–13 декабря.")).toBe("Итоги недели, с седьмого по тринадцатое декабря.");
    expect(speakNumbersRu("Сегодня вторник, 3 марта 2025 года.")).toBe(
      "Сегодня вторник, третье марта две тысячи двадцать пятого года."
    );
    expect(speakNumbersRu("В 2026 году всё получится.")).toBe("В две тысячи двадцать шестом году всё получится.");
  });

  it("reads times, ordinals, percentages and counts", () => {
    expect(speakNumbersRu("Бриф придёт в 08:00, вопрос в 21:05.")).toBe(
      "Бриф придёт в восемь ноль-ноль, вопрос в двадцать один ноль пять."
    );
    expect(speakNumbersRu("Это 2-й раз и 1-е место.")).toBe("Это второй раз и первое место.");
    expect(speakNumbersRu("Готово 75% работы.")).toBe("Готово семьдесят пять процентов работы.");
    expect(speakNumbersRu("За ночь выполнено 2 из 3. Осталась 1 задача.")).toBe(
      "За ночь выполнено два из трёх. Осталась одна задача."
    );
  });

  it("leaves decimals and English sentences alone", () => {
    expect(speakNumbersRu("Пауза 2,5 секунды.")).toBe("Пауза 2,5 секунды.");
    expect(speakNumbersRu("It is 8 December. Сегодня 8 декабря.")).toBe("It is 8 December. Сегодня восьмое декабря.");
  });
});
