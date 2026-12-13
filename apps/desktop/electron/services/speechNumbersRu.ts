/**
 * Russian numbers for the voice: speech engines read "8 декабря" as "восемь декабря",
 * so dates, times, ordinals and counts are spelled out before synthesis
 * ("восьмое декабря", "в двадцать один ноль-ноль", "пять задач").
 */

type Gender = "m" | "f" | "n";

const UNITS: Record<Gender, string[]> = {
  m: ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"],
  f: ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"],
  n: ["", "одно", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"]
};
const TEENS = [
  "десять",
  "одиннадцать",
  "двенадцать",
  "тринадцать",
  "четырнадцать",
  "пятнадцать",
  "шестнадцать",
  "семнадцать",
  "восемнадцать",
  "девятнадцать"
];
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];

/** "тысяча / тысячи / тысяч" for a count. */
function pluralRu(count: number, forms: [string, string, string]): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 >= 11 && mod100 <= 14) return forms[2];
  if (mod10 === 1) return forms[0];
  if (mod10 >= 2 && mod10 <= 4) return forms[1];
  return forms[2];
}

function belowThousand(n: number, gender: Gender): string[] {
  const words = [HUNDREDS[Math.floor(n / 100)]!];
  const rest = n % 100;
  if (rest >= 10 && rest < 20) words.push(TEENS[rest - 10]!);
  else words.push(TENS[Math.floor(rest / 10)]!, UNITS[gender][rest % 10]!);
  return words.filter(Boolean);
}

/** 21 → "двадцать один"; gender agrees with the noun that follows (одна задача). */
export function cardinalRu(n: number, gender: Gender = "m"): string {
  if (n === 0) return "ноль";
  const words: string[] = [];
  const millions = Math.floor(n / 1_000_000);
  const thousands = Math.floor((n % 1_000_000) / 1000);
  const rest = n % 1000;
  if (millions) words.push(...belowThousand(millions, "m"), pluralRu(millions, ["миллион", "миллиона", "миллионов"]));
  if (thousands) words.push(...belowThousand(thousands, "f"), pluralRu(thousands, ["тысяча", "тысячи", "тысяч"]));
  if (rest) words.push(...belowThousand(rest, gender));
  return words.join(" ");
}

const GEN_UNITS = ["", "одного", "двух", "трёх", "четырёх", "пяти", "шести", "семи", "восьми", "девяти"];
const GEN_TEENS = TEENS.map((word) => word.slice(0, -1) + "и");
const GEN_TENS = ["", "", "двадцати", "тридцати", "сорока", "пятидесяти", "шестидесяти", "семидесяти", "восьмидесяти", "девяноста"];
const GEN_HUNDREDS = ["", "ста", "двухсот", "трёхсот", "четырёхсот", "пятисот", "шестисот", "семисот", "восьмисот", "девятисот"];

/** Genitive cardinal, "из трёх": below a thousand; larger numbers stay nominative. */
export function cardinalGenRu(n: number): string {
  if (n <= 0 || n >= 1000) return cardinalRu(n);
  const rest = n % 100;
  const words = [GEN_HUNDREDS[Math.floor(n / 100)]!];
  if (rest >= 10 && rest < 20) words.push(GEN_TEENS[rest - 10]!);
  else words.push(GEN_TENS[Math.floor(rest / 10)]!, GEN_UNITS[rest % 10]!);
  return words.filter(Boolean).join(" ");
}

/** Masculine nominative ordinals; other forms are derived from the ending. */
const ORD_UNITS = ["", "первый", "второй", "третий", "четвёртый", "пятый", "шестой", "седьмой", "восьмой", "девятый"];
const ORD_TEENS = [
  "десятый",
  "одиннадцатый",
  "двенадцатый",
  "тринадцатый",
  "четырнадцатый",
  "пятнадцатый",
  "шестнадцатый",
  "семнадцатый",
  "восемнадцатый",
  "девятнадцатый"
];
const ORD_TENS = ["", "", "двадцатый", "тридцатый", "сороковой", "пятидесятый", "шестидесятый", "семидесятый", "восьмидесятый", "девяностый"];
const ORD_HUNDREDS = ["", "сотый", "двухсотый", "трёхсотый", "четырёхсотый", "пятисотый", "шестисотый", "семисотый", "восьмисотый", "девятисотый"];
const ORD_THOUSANDS = ["", "тысячный", "двухтысячный", "трёхтысячный"];

/** Case of an ordinal: nom/acc neuter ("восьмое"), masc nom ("восьмой"), genitive, dative, prepositional. */
export type OrdinalForm = "n" | "m" | "f" | "gen" | "dat" | "prep";

function inflect(word: string, form: OrdinalForm): string {
  if (word === "третий") {
    return { n: "третье", m: "третий", f: "третья", gen: "третьего", dat: "третьему", prep: "третьем" }[form];
  }
  const stem = word.slice(0, -2);
  return stem + { n: "ое", m: word.slice(-2), f: "ая", gen: "ого", dat: "ому", prep: "ом" }[form];
}

/** 2026 → "две тысячи двадцать шестого" (gen): every part cardinal except the last. */
export function ordinalRu(n: number, form: OrdinalForm = "n"): string {
  if (n <= 0 || n >= 10_000) return cardinalRu(n);
  const thousands = Math.floor(n / 1000);
  const hundreds = Math.floor((n % 1000) / 100);
  const rest = n % 100;
  const prefix: string[] = [];
  if (!hundreds && !rest) return inflect(ORD_THOUSANDS[thousands] ?? "тысячный", form);
  if (thousands) prefix.push(cardinalRu(thousands * 1000));
  if (!rest) return [...prefix, inflect(ORD_HUNDREDS[hundreds]!, form)].join(" ");
  if (hundreds) prefix.push(HUNDREDS[hundreds]!);
  let last: string;
  if (rest < 10) last = ORD_UNITS[rest]!;
  else if (rest < 20) last = ORD_TEENS[rest - 10]!;
  else if (rest % 10 === 0) last = ORD_TENS[rest / 10]!;
  else {
    prefix.push(TENS[Math.floor(rest / 10)]!);
    last = ORD_UNITS[rest % 10]!;
  }
  return [...prefix, inflect(last, form)].join(" ");
}

const MONTHS = "января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря";
/** The preposition before a date decides its case: "до восьмого", "к восьмому", "на восьмое". */
function dateForm(preposition: string | undefined): OrdinalForm {
  const word = preposition?.toLowerCase();
  if (!word) return "n";
  if (["до", "с", "со", "от", "после", "около", "для", "без", "из", "у", "кроме", "вместо"].includes(word)) return "gen";
  if (["к", "ко"].includes(word)) return "dat";
  if (["о", "об", "при"].includes(word)) return "prep";
  return "n";
}

/** Nouns counted in the feminine: "одна задача", "две минуты". */
const FEMININE =
  /^(задач|минут|секунд|недел|ноч|заметк|строк|страниц|ошибк|иде|запис|встреч|цел|тысяч|карусел|верси|сесси|книг|песн|фраз|причин|част|вещ|штук|голосов[ыо]|задачк)/i;

/** Spells out the numbers of one Russian sentence. */
function sentence(text: string): string {
  return (
    text
      // "7–13 декабря" → "с седьмого по тринадцатое декабря"
      .replace(
        new RegExp(`(?<![\\d.,])(\\d{1,2})\\s*[–—-]\\s*(\\d{1,2})\\s+(${MONTHS})`, "giu"),
        (_m, from: string, to: string, month: string) =>
          `с ${ordinalRu(Number(from), "gen")} по ${ordinalRu(Number(to), "n")} ${month}`
      )
      // "до 8 декабря 2026 года" → "до восьмого декабря две тысячи двадцать шестого года"
      .replace(
        new RegExp(
          `(?:(?<prep>[\\p{L}]+)\\s+)?(?<![\\d.,])(?<day>\\d{1,2})\\s+(?<month>${MONTHS})(?:\\s+(?<year>\\d{4})(?:\\s*(?:года|г\\.?)(?=[\\s,.!?;:]|$))?)?`,
          "giu"
        ),
        (...args: unknown[]) => {
          const groups = args.at(-1) as { prep?: string; day: string; month: string; year?: string };
          const day = Number(groups.day);
          if (day < 1 || day > 31) return String(args[0]);
          const prep = groups.prep ? `${groups.prep} ` : "";
          const form = dateForm(groups.prep);
          const year = groups.year ? ` ${ordinalRu(Number(groups.year), "gen")} года` : "";
          return `${prep}${ordinalRu(day, form)} ${groups.month}${year}`;
        }
      )
      // "в 2026 году" → "в две тысячи двадцать шестом году"
      .replace(/(?<![\d.,])(\d{4})\s+(году|года|год)(?=[\s,.!?;:]|$)/giu, (_m, year: string, noun: string) => {
        const form: OrdinalForm = noun.toLowerCase() === "году" ? "prep" : noun.toLowerCase() === "года" ? "gen" : "m";
        return `${ordinalRu(Number(year), form)} ${noun}`;
      })
      // "21:00" → "двадцать один ноль-ноль", "8:05" → "восемь ноль пять"
      .replace(/(?<![\d:.,])([01]?\d|2[0-3]):([0-5]\d)(?![\d:])/g, (_m, h: string, mm: string) => {
        const minutes = Number(mm);
        const spoken = minutes === 0 ? "ноль-ноль" : minutes < 10 ? `ноль ${cardinalRu(minutes, "f")}` : cardinalRu(minutes, "f");
        return `${cardinalRu(Number(h))} ${spoken}`;
      })
      // "8-е", "1-й", "3-го" → ordinal in the form the suffix shows
      .replace(/(?<![\d.,])(\d{1,4})-(е|ое|й|ый|ий|ой|я|ая|го|ого|му|ому|м|ом)(?![\p{L}])/giu, (_m, n: string, suffix: string) => {
        const form: OrdinalForm = /^(го|ого)$/i.test(suffix)
          ? "gen"
          : /^(му|ому)$/i.test(suffix)
            ? "dat"
            : /^(м|ом)$/i.test(suffix)
              ? "prep"
              : /^(я|ая)$/i.test(suffix)
                ? "f"
                : /^(е|ое)$/i.test(suffix)
                  ? "n"
                  : "m";
        return ordinalRu(Number(n), form);
      })
      // "75%" → "семьдесят пять процентов"
      .replace(/(?<![\d.,])(\d{1,9})\s?%/g, (_m, n: string) => {
        const count = Number(n);
        return `${cardinalRu(count)} ${pluralRu(count, ["процент", "процента", "процентов"])}`;
      })
      // "2 из 3" → "два из трёх"; "до 5 минут" → "до пяти минут"
      .replace(/(?<=(?:^|\s)(?:из|до|от|около|более|менее|свыше|без)\s)(\d{1,3})(?![\d%-]|[.,:]\d)/giu, (_m, n: string) =>
        cardinalGenRu(Number(n))
      )
      // Plain counts, agreeing with a feminine noun after them: "1 задача" → "одна задача"
      .replace(/(?<![\d.,:\p{L}])(\d{1,9})(?![\d.,:]\d)(?![\p{L}\d])(\s+(\p{L}+))?/gu, (_m, n: string, tail?: string, noun?: string) => {
        const gender: Gender = noun && FEMININE.test(noun) ? "f" : "m";
        return `${cardinalRu(Number(n), gender)}${tail ?? ""}`;
      })
  );
}

/** Spells out numbers in Russian sentences; sentences in other languages stay as they are. */
export function speakNumbersRu(text: string): string {
  // Split only at a sentence end followed by a space, so "2.5" and "08.12" stay whole.
  return text
    .split(/(?<=[.!?…])\s+/)
    .map((part) => (/\d/.test(part) && isMostlyCyrillic(part) ? sentence(part) : part))
    .join(" ");
}

function isMostlyCyrillic(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  return letters.filter((letter) => /\p{Script=Cyrillic}/u.test(letter)).length / letters.length >= 0.5;
}
