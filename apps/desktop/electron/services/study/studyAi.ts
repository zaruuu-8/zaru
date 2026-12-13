/** Prompts and parsing for the study helpers (cards from notes, notes from a lecture). */

export function cardsPrompt(title: string, subject: string, markdown: string, count: number): string {
  return `Ты помогаешь студенту учиться. Предмет: «${subject}». Тема: «${title}».
Сделай ${count} карточек для интервального повторения по этому конспекту.
Правила:
- язык карточек — тот же, что в конспекте (английский курс → английские карточки);
- один факт на карточку; вопрос конкретный, ответ короткий (до 25 слов);
- определения, формулы, причины и следствия, сравнения, примеры — то, что спросят на тесте;
- не выдумывай того, чего нет в конспекте; если конспект пустой, верни [].
Ответь ТОЛЬКО JSON-массивом: [{"q":"вопрос","a":"ответ"}]

Конспект:
${markdown.slice(0, 40_000)}`;
}

export function notesPrompt(title: string, subject: string, raw: string): string {
  return `Ты помогаешь студенту вести конспекты. Предмет: «${subject}». Тема: «${title}».
Ниже сырой текст (лекция, слайды, расшифровка или учебник). Сделай из него аккуратный конспект в Markdown:
- язык — тот же, что у текста;
- подзаголовки ###, короткие пункты, формулы в \`code\` или LaTeX $...$;
- в конце раздел "### Key terms" со строками «- термин — определение»;
- только то, что есть в тексте, без воды и без вступлений.
Ответь только конспектом, без пояснений.

Текст:
${raw.slice(0, 60_000)}`;
}

export function parseCardsJson(text: string): Array<{ question: string; answer: string }> {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end <= start) return [];
  try {
    const value = JSON.parse(text.slice(start, end + 1)) as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .map((item) => {
        const record = item as { q?: unknown; a?: unknown; question?: unknown; answer?: unknown };
        return { question: String(record.q ?? record.question ?? "").trim(), answer: String(record.a ?? record.answer ?? "").trim() };
      })
      .filter((card) => card.question && card.answer)
      .slice(0, 40);
  } catch {
    return [];
  }
}

export function cleanNotes(text: string): string {
  return text
    .replace(/^```(?:markdown|md)?\s*\n/i, "")
    .replace(/\n```\s*$/, "")
    .trim();
}
