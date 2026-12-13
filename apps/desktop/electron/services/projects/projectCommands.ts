import type { Area, ProjectStatus } from "./projectArchive.js";

/** Project commands Zaru handles itself, without a model (except connect and refresh). */
export type ProjectCommand =
  | { kind: "connect"; folder: string; name?: string; area?: Area }
  | { kind: "add"; name: string; area?: Area }
  | { kind: "list" }
  | { kind: "about"; name: string }
  | { kind: "status"; name: string; status: ProjectStatus }
  | { kind: "area"; name: string; area: Area }
  | { kind: "refresh"; name?: string }
  | { kind: "link"; name: string; link: string }
  | { kind: "note"; text: string };

const LEAD = String.raw`^(?:zaru|зару)?[,\s]*(?:пожалуйста\s+)?`;
const AREA_WORD = String.raw`(работ\S*|учёб\S*|учеб\S*|стартап\S*|сайд\S*|side\S*|личн\S*|друго\S*)`;

export function areaFromWord(word: string | undefined): Area | undefined {
  const value = word?.toLowerCase().replace(/ё/g, "е");
  if (!value) return undefined;
  if (value.startsWith("работ")) return "work";
  if (value.startsWith("учеб")) return "study";
  if (value.startsWith("стартап")) return "startup";
  if (value.startsWith("сайд") || value.startsWith("side")) return "side";
  if (value.startsWith("личн")) return "personal";
  if (value.startsWith("друг")) return "other";
  return undefined;
}

function statusFromWords(words: string): ProjectStatus | undefined {
  const value = words.toLowerCase().replace(/ё/g, "е");
  if (/^(готов|заверш|законч|сделан)/.test(value)) return "done";
  if (/^(в архив|закрыт|отмен|брошен)/.test(value)) return "dropped";
  if (/пауз/.test(value)) return "paused";
  if (/^(снова в работе|в работе|возобнов|активн)/.test(value)) return "active";
  return undefined;
}

const clean = (text: string) => text.trim().replace(/^[«"']|[»"']$/g, "").replace(/[.!?]+$/, "").trim();

export function parseProjectCommand(input: string): ProjectCommand | undefined {
  const text = input.trim().replace(/\s+/g, " ");

  const connect = new RegExp(
    `${LEAD}(?:подключи|добавь|изучи|просканируй|запомни|сохрани|разбери)\\s+(?:мне\\s+)?(?:папку|директорию|каталог|проект)\\s+["«']?((?:~|/)[^"»']*?)["»']?(?:\\s+(?:как)\\s+(?:проект\\s+)?([^,(]+?))?(?:\\s*[,(]\\s*(?:сфера\\s+|это\\s+)?${AREA_WORD}\\)?)?\\s*[.!]?$`,
    "iu"
  ).exec(text);
  if (connect) {
    const area = areaFromWord(connect[3]);
    return {
      kind: "connect",
      folder: connect[1]!.trim(),
      ...(connect[2] ? { name: clean(connect[2]) } : {}),
      ...(area ? { area } : {})
    };
  }

  const link = new RegExp(`${LEAD}(?:добавь|привяжи)\\s+(?:в|к)\\s+проект\\S*\\s+(.+?)\\s+(?:ссылку\\s+)?(https?://\\S+)\\s*$`, "iu").exec(text);
  if (link) return { kind: "link", name: clean(link[1]!), link: link[2]! };

  const add = new RegExp(
    `${LEAD}(?:добавь|создай|заведи)\\s+(?:новый\\s+)?проект\\s+(?![~/])(.+?)(?:\\s*[,(—-]\\s*(?:сфера\\s+|это\\s+)?${AREA_WORD}\\)?)?\\s*[.!]?$`,
    "iu"
  ).exec(text);
  if (add) {
    const area = areaFromWord(add[2]);
    return { kind: "add", name: clean(add[1]!), ...(area ? { area } : {}) };
  }

  if (
    new RegExp(
      `${LEAD}(?:покажи\\s+)?(?:мне\\s+)?(?:мои|все|список|карт[ауы]|какие\\s+(?:у\\s+меня\\s+)?(?:сейчас\\s+)?(?:есть\\s+)?)\\s*(?:мои\\s+|моих\\s+)?проект\\S*(?:\\s+(?:сейчас|есть|у\\s+меня))?\\s*[?.!]?$`,
      "iu"
    ).test(text) ||
    /^над\s+чем\s+я\s+(?:сейчас\s+)?работаю/iu.test(text)
  ) {
    return { kind: "list" };
  }

  const refresh = new RegExp(`${LEAD}обнови\\s+(?:все\\s+)?(?:проекты|проект\\s+(.+?))\\s*[.!]?$`, "iu").exec(text);
  if (refresh) return { kind: "refresh", ...(refresh[1] ? { name: clean(refresh[1]) } : {}) };

  // Only the name may follow: «…? Что сделать дальше?» goes to the chat, which gets the card as context.
  const about =
    new RegExp(`${LEAD}(?:что|как)\\s+(?:там\\s+|у\\s+меня\\s+)?(?:по|с)\\s+проект(?:у|ом)?\\s+([^?]+?)\\s*\\??$`, "iu").exec(text) ??
    new RegExp(`${LEAD}(?:расскажи|напомни)\\s+(?:мне\\s+)?(?:про|о|об)\\s+проект\\S*\\s+([^?]+?)\\s*\\??$`, "iu").exec(text);
  if (about) return { kind: "about", name: clean(about[1]!) };

  const area = new RegExp(`^проект\\s+(.+?)\\s+(?:—|-|это|относится\\s+к|в\\s+сферу|сфера)\\s*${AREA_WORD}\\s*[.!]?$`, "iu").exec(text);
  if (area && areaFromWord(area[2])) return { kind: "area", name: clean(area[1]!), area: areaFromWord(area[2])! };

  const status =
    /^проект\s+(.+?)\s+(?:—\s*)?(готов|завершён|завершен|закончен|на\s+паузу|на\s+паузе|в\s+архив|закрыт|отменён|отменен|снова\s+в\s+работе|в\s+работе|возобновл\S*)\s*[.!]?$/iu.exec(text);
  if (status) {
    const value = statusFromWords(status[2]!);
    if (value) return { kind: "status", name: clean(status[1]!), status: value };
  }
  const verb =
    /^(?:поставь\s+проект\s+(.+?)\s+на\s+паузу|заверши\s+проект\s+(.+?)|архивируй\s+проект\s+(.+?)|возобнови\s+проект\s+(.+?))\s*[.!]?$/iu.exec(text);
  if (verb) {
    if (verb[1]) return { kind: "status", name: clean(verb[1]), status: "paused" };
    if (verb[2]) return { kind: "status", name: clean(verb[2]), status: "done" };
    if (verb[3]) return { kind: "status", name: clean(verb[3]), status: "dropped" };
    if (verb[4]) return { kind: "status", name: clean(verb[4]), status: "active" };
  }

  const note = /^(?:zaru|зару)?[,\s]*(?:запомни|запиши|заметка)(?=[\s:,]|$)[:,]?\s*(.+)$/isu.exec(text);
  if (note) return { kind: "note", text: note[1]!.trim() };
  return undefined;
}
