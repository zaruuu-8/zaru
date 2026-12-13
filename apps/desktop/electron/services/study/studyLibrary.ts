import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";

/**
 * Study: subjects are folders (University/<Subject>), topics are notes inside them
 * (Notes/19 - Laws of heredity.md). Cards live in the note itself, readable in Obsidian:
 *
 *   ## Карточки
 *   - What does Mendel's first law say? :: Uniformity of the F1 generation
 *
 * plus «term — definition» lines under a «Key terms» / «Термины» heading. Only the review
 * schedule (spaced repetition) is kept outside the vault, in Zaru's own folder.
 */

export const CARDS_HEADING = "Карточки";
const CARD_HEADINGS = /^(карточки|flashcards|cards)$/i;
const TERM_HEADINGS = /(key terms|термины|глоссарий|glossary|definitions|определения)/i;
const OVERVIEW_RE = /^00\s*-\s*(course overview|обзор|о курсе)/i;
const REQUIREMENTS_RE = /^01\s*-\s*(requirements|требования)/i;
/** Index pages and empty templates are not topics. */
const NOT_TOPIC_RE = /^00\s*-\s*|index|syllabus|указатель|^_/i;

export interface StudyCard {
  id: string;
  question: string;
  answer: string;
  /** "card" — written as a card; "term" — taken from a key-terms list. */
  source: "card" | "term";
}

export interface CardState {
  ease: number;
  /** Days. */
  interval: number;
  reps: number;
  lapses: number;
  due: string;
  last?: string;
}

export type Grade = 0 | 1 | 2 | 3;

export interface StudyTopic {
  /** Vault-relative path. */
  path: string;
  subject: string;
  number?: number;
  title: string;
  /** From «**Official date:** 3 November 2026» or «Дата:». */
  date?: string;
  kind?: string;
  /** The note has real notes, not just the template headings. */
  filled: boolean;
  words: number;
  cards: number;
  due: number;
  fresh: number;
}

export interface StudySubject {
  name: string;
  path: string;
  topics: number;
  filled: number;
  cards: number;
  due: number;
  fresh: number;
  /** Next dated session from today on. */
  next?: { title: string; date: string; path: string };
  schedule?: string;
}

function hash(...parts: string[]): string {
  return crypto.createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 14);
}

function sections(markdown: string): Array<{ heading: string; body: string }> {
  const out: Array<{ heading: string; body: string }> = [];
  let current = { heading: "", body: "" };
  for (const line of markdown.split(/\r?\n/)) {
    const match = /^#{2,4}\s+(.+?)\s*$/.exec(line);
    if (match) {
      out.push(current);
      current = { heading: match[1]!, body: "" };
    } else current.body += `${line}\n`;
  }
  out.push(current);
  return out;
}

/** Cards written in the note, and terms from a key-terms list. */
export function parseCards(markdown: string, rel: string): StudyCard[] {
  const cards: StudyCard[] = [];
  const seen = new Set<string>();
  const add = (question: string, answer: string, source: StudyCard["source"]) => {
    const q = question.replace(/\*\*|__/g, "").trim();
    const a = answer.replace(/\*\*|__/g, "").trim();
    if (q.length < 2 || a.length < 1 || seen.has(q.toLowerCase())) return;
    seen.add(q.toLowerCase());
    cards.push({ id: hash(rel, q), question: q, answer: a, source });
  };
  for (const section of sections(markdown)) {
    const isCards = CARD_HEADINGS.test(section.heading.trim());
    const isTerms = TERM_HEADINGS.test(section.heading);
    for (const raw of section.body.split("\n")) {
      const line = raw.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim();
      if (!line) continue;
      const pair = /^(.+?)\s*::\s*(.+)$/.exec(line);
      // «question :: answer» counts anywhere in the note.
      if (pair) add(pair[1]!, pair[2]!, "card");
      else if (isTerms && !isCards) {
        const term = /^(.{2,80}?)\s+[—–-]\s+(.{3,})$/.exec(line) ?? /^\*\*(.+?)\*\*\s*:?\s*(.{3,})$/.exec(line);
        if (term) add(term[1]!, term[2]!, "term");
      }
    }
  }
  return cards;
}

/** Text the user wrote, without the template's headings, labels and empty checkboxes. */
export function noteWords(markdown: string): number {
  const text = markdown
    .replace(/^---\n[\s\S]*?\n---\n?/, "")
    .replace(/^#.*$/gm, "")
    .replace(/^\*\*[^*]+:\*\*.*$/gm, "")
    .replace(/^\s*[-*]\s*(\[[ x]\])?\s*$/gim, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ");
  return text.split(/\s+/).filter((word) => word.length > 1).length;
}

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  января: 1, февраля: 2, марта: 3, апреля: 4, мая: 5, июня: 6, июля: 7, августа: 8, сентября: 9, октября: 10, ноября: 11, декабря: 12
};

export function topicDate(markdown: string): string | undefined {
  const line = /\*\*(?:official date|date|дата)[^*]*:\*\*\s*(.+)/i.exec(markdown)?.[1]?.trim();
  if (!line) return undefined;
  const iso = /(\d{4})-(\d{2})-(\d{2})/.exec(line);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const words = /(\d{1,2})\s+([A-Za-zА-Яа-яё]+)\s+(\d{4})/.exec(line);
  const month = words ? MONTHS[words[2]!.toLowerCase()] : undefined;
  if (words && month) return `${words[3]}-${String(month).padStart(2, "0")}-${words[1]!.padStart(2, "0")}`;
  return undefined;
}

export function scheduleCard(state: CardState | undefined, grade: Grade, now: Date): CardState {
  const prev = state ?? { ease: 2.5, interval: 0, reps: 0, lapses: 0, due: now.toISOString() };
  let { ease, interval, reps, lapses } = prev;
  if (grade === 0) {
    reps = 0;
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    // Again: back in 10 minutes, still today.
    return { ease, interval: 0, reps, lapses, due: new Date(now.getTime() + 10 * 60_000).toISOString(), last: now.toISOString() };
  }
  if (grade === 1) {
    ease = Math.max(1.3, ease - 0.15);
    interval = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2));
  } else if (grade === 2) {
    interval = reps === 0 ? 1 : reps === 1 ? 3 : Math.round(interval * ease);
  } else {
    ease += 0.15;
    interval = reps === 0 ? 4 : Math.round(Math.max(interval, 1) * ease * 1.3);
  }
  reps += 1;
  const due = new Date(now.getFullYear(), now.getMonth(), now.getDate() + interval, 4, 0, 0);
  return { ease: Math.round(ease * 100) / 100, interval, reps, lapses, due: due.toISOString(), last: now.toISOString() };
}

/** Human label for the next review after each grade, shown on the buttons. */
export function gradePreview(state: CardState | undefined, now: Date): Record<Grade, string> {
  const label = (next: CardState) => {
    if (next.interval === 0) return "10 мин";
    if (next.interval < 30) return `${next.interval} дн.`;
    if (next.interval < 365) return `${Math.round(next.interval / 30)} мес.`;
    return `${Math.round(next.interval / 365)} г.`;
  };
  return {
    0: label(scheduleCard(state, 0, now)),
    1: label(scheduleCard(state, 1, now)),
    2: label(scheduleCard(state, 2, now)),
    3: label(scheduleCard(state, 3, now))
  };
}

export interface QuizQuestion {
  cardId: string;
  question: string;
  options: string[];
  correct: number;
  topic: string;
}

/** Multiple choice from the subject's own cards: wrong options are other cards' answers. */
export function buildQuiz(
  cards: Array<StudyCard & { topic: string }>,
  count: number,
  random: () => number = Math.random
): QuizQuestion[] {
  const pool = cards.filter((card) => card.answer.length <= 220);
  const shuffled = [...pool].sort(() => random() - 0.5);
  const out: QuizQuestion[] = [];
  for (const card of shuffled) {
    if (out.length >= count) break;
    const others = [...new Set(pool.filter((item) => item.id !== card.id && item.answer !== card.answer).map((item) => item.answer))]
      .sort(() => random() - 0.5)
      .slice(0, 3);
    if (others.length < 2) continue;
    const options = [...others, card.answer].sort(() => random() - 0.5);
    out.push({ cardId: card.id, question: card.question, options, correct: options.indexOf(card.answer), topic: card.topic });
  }
  return out;
}

export class StudyLibrary {
  constructor(
    /** Absolute vault path. */
    private readonly vault: string,
    /** Vault-relative study folder, e.g. "University". */
    readonly folder: string,
    private readonly stateFile: string
  ) {}

  get root(): string {
    return path.join(this.vault, this.folder);
  }

  rel(file: string): string {
    return path.relative(this.vault, file).split(path.sep).join("/");
  }

  abs(rel: string): string {
    const file = path.resolve(this.vault, rel);
    if (!file.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Это не заметка учёбы.");
    return file;
  }

  async states(): Promise<Record<string, CardState>> {
    return fs
      .readFile(this.stateFile, "utf8")
      .then((raw) => JSON.parse(raw) as Record<string, CardState>)
      .catch(() => ({}));
  }

  async grade(cardId: string, grade: Grade, now = new Date()): Promise<CardState> {
    const states = await this.states();
    const next = scheduleCard(states[cardId], grade, now);
    states[cardId] = next;
    await fs.mkdir(path.dirname(this.stateFile), { recursive: true });
    await fs.writeFile(this.stateFile, JSON.stringify(states), "utf8");
    return next;
  }

  async subjectNames(): Promise<string[]> {
    const entries = await fs.readdir(this.root, { withFileTypes: true }).catch(() => []);
    return entries
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !entry.name.startsWith("_"))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  }

  /** All topic notes of a subject (any depth), with overview and requirements kept apart. */
  async subjectFiles(subject: string): Promise<{ overview?: string; requirements?: string; topics: string[] }> {
    const base = path.join(this.root, subject);
    const result: { overview?: string; requirements?: string; topics: string[] } = { topics: [] };
    const walk = async (dir: string, depth: number): Promise<void> => {
      for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
        if (entry.name.startsWith(".")) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory() && depth < 3) await walk(full, depth + 1);
        else if (entry.name.endsWith(".md")) {
          const name = entry.name.replace(/\.md$/, "");
          if (depth === 0 && OVERVIEW_RE.test(name)) result.overview = full;
          else if (depth === 0 && REQUIREMENTS_RE.test(name)) result.requirements = full;
          else if (!NOT_TOPIC_RE.test(name)) result.topics.push(full);
        }
      }
    };
    await walk(base, 0);
    result.topics.sort((a, b) => path.basename(a).localeCompare(path.basename(b), undefined, { numeric: true }));
    return result;
  }

  async readTopic(file: string, states: Record<string, CardState>, now: Date): Promise<{ topic: StudyTopic; markdown: string; cards: StudyCard[] }> {
    const markdown = await fs.readFile(file, "utf8");
    const rel = this.rel(file);
    const name = path.basename(file, ".md");
    const numbered = /^(\d+)\s*-\s*(.+)$/.exec(name);
    const heading = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
    const cards = parseCards(markdown, rel);
    const due = cards.filter((card) => states[card.id] && new Date(states[card.id]!.due) <= now).length;
    const fresh = cards.filter((card) => !states[card.id]).length;
    const words = noteWords(markdown);
    const kind = /\*\*(?:session type|тип)[^*]*:\*\*\s*(.+)/i.exec(markdown)?.[1]?.replace(/\.$/, "").trim();
    const date = topicDate(markdown);
    const subject = rel.split("/")[1] ?? "";
    return {
      topic: {
        path: rel,
        subject,
        ...(numbered ? { number: Number(numbered[1]) } : {}),
        title: heading ?? numbered?.[2] ?? name,
        ...(date ? { date } : {}),
        ...(kind ? { kind } : {}),
        filled: words >= 25 || cards.length > 0,
        words,
        cards: cards.length,
        due,
        fresh
      },
      markdown,
      cards
    };
  }

  async subject(name: string, now = new Date()) {
    const files = await this.subjectFiles(name);
    const states = await this.states();
    const topics = [];
    const cards: Array<StudyCard & { topic: string; path: string }> = [];
    for (const file of files.topics) {
      const read = await this.readTopic(file, states, now);
      topics.push(read.topic);
      for (const card of read.cards) cards.push({ ...card, topic: read.topic.title, path: read.topic.path });
    }
    const read = (file?: string) => (file ? fs.readFile(file, "utf8").catch(() => "") : Promise.resolve(""));
    return { name, topics, cards, overview: await read(files.overview), requirements: await read(files.requirements), states };
  }

  async overview(now = new Date()): Promise<StudySubject[]> {
    const today = now.toISOString().slice(0, 10);
    const out: StudySubject[] = [];
    for (const name of await this.subjectNames()) {
      const subject = await this.subject(name, now);
      const next = subject.topics.filter((topic) => topic.date && topic.date >= today).sort((a, b) => a.date!.localeCompare(b.date!))[0];
      const schedule = /\*\*(?:schedule|расписание)[^*]*:\*\*\s*(.+)/i.exec(subject.overview)?.[1]?.trim();
      out.push({
        name,
        path: `${this.folder}/${name}`,
        topics: subject.topics.length,
        filled: subject.topics.filter((topic) => topic.filled).length,
        cards: subject.cards.length,
        due: subject.topics.reduce((sum, topic) => sum + topic.due, 0),
        fresh: subject.topics.reduce((sum, topic) => sum + topic.fresh, 0),
        ...(next ? { next: { title: next.title, date: next.date!, path: next.path } } : {}),
        ...(schedule ? { schedule } : {})
      });
    }
    return out;
  }

  /** Cards to go through now: due ones first, then up to `newLimit` never seen. */
  async reviewQueue(subject: string | undefined, now = new Date(), newLimit = 20) {
    const names = subject ? [subject] : await this.subjectNames();
    const due: Array<StudyCard & { topic: string; path: string; subject: string; state?: CardState }> = [];
    const fresh: typeof due = [];
    for (const name of names) {
      const data = await this.subject(name, now);
      for (const card of data.cards) {
        const state = data.states[card.id];
        if (state && new Date(state.due) <= now) due.push({ ...card, subject: name, state });
        else if (!state) fresh.push({ ...card, subject: name });
      }
    }
    due.sort((a, b) => a.state!.due.localeCompare(b.state!.due));
    return [...due, ...fresh.slice(0, newLimit)];
  }

  /** Adds cards under «## Карточки» (created at the end if missing); skips questions already there. */
  async appendCards(rel: string, cards: Array<{ question: string; answer: string }>): Promise<number> {
    const file = this.abs(rel);
    let markdown = await fs.readFile(file, "utf8");
    const existing = new Set(parseCards(markdown, rel).map((card) => card.question.toLowerCase()));
    const lines = cards
      .map((card) => ({ q: card.question.replace(/::/g, ":").replace(/\n/g, " ").trim(), a: card.answer.replace(/::/g, ":").replace(/\n/g, " ").trim() }))
      .filter((card) => card.q && card.a && !existing.has(card.q.toLowerCase()))
      .map((card) => `- ${card.q} :: ${card.a}`);
    if (!lines.length) return 0;
    const headingRe = new RegExp(`^##\\s+${CARDS_HEADING}\\s*$`, "m");
    const match = headingRe.exec(markdown);
    if (match) {
      // Insert at the end of the cards section (before the next ## heading).
      const start = match.index + match[0].length;
      const rest = markdown.slice(start);
      const next = /\n##\s/.exec(rest);
      const end = next ? start + next.index : markdown.length;
      markdown = `${markdown.slice(0, end).replace(/\s*$/, "")}\n${lines.join("\n")}\n${markdown.slice(end)}`;
    } else {
      markdown = `${markdown.replace(/\s*$/, "")}\n\n## ${CARDS_HEADING}\n\n${lines.join("\n")}\n`;
    }
    await fs.writeFile(file, markdown, "utf8");
    return lines.length;
  }

  /** Puts structured notes under «## Class notes» / «## Конспект» (or a new «## Конспект» section). */
  async appendNotes(rel: string, notes: string): Promise<void> {
    const file = this.abs(rel);
    let markdown = await fs.readFile(file, "utf8");
    const match = /^##\s+(class notes|конспект|notes|заметки)\s*$/im.exec(markdown);
    const block = notes.trim();
    if (match) {
      const start = match.index + match[0].length;
      const rest = markdown.slice(start);
      const next = /\n##\s/.exec(rest);
      const end = next ? start + next.index : markdown.length;
      markdown = `${markdown.slice(0, end).replace(/\s*$/, "")}\n\n${block}\n${markdown.slice(end)}`;
    } else {
      markdown = `${markdown.replace(/\s*$/, "")}\n\n## Конспект\n\n${block}\n`;
    }
    await fs.writeFile(file, markdown, "utf8");
  }

  async createSubject(name: string): Promise<string> {
    const clean = name.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) throw new Error("Нужно название предмета.");
    const dir = path.join(this.root, clean);
    await fs.mkdir(path.join(dir, "Notes"), { recursive: true });
    const overview = path.join(dir, "00 - Course Overview.md");
    if (!(await fs.stat(overview).then(() => true, () => false))) {
      await fs.writeFile(overview, `# ${clean}\n\n**Schedule:** \n\n## Что важно в этом семестре\n\n- \n`, "utf8");
    }
    return clean;
  }

  async createTopic(subject: string, title: string): Promise<string> {
    const clean = title.replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    if (!clean) throw new Error("Нужно название темы.");
    const files = await this.subjectFiles(subject);
    const numbers = files.topics.map((file) => Number(/^(\d+)/.exec(path.basename(file))?.[1] ?? 0));
    const next = Math.max(0, ...numbers) + 1;
    const dir = path.join(this.root, subject, "Notes");
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${String(next).padStart(2, "0")} - ${clean}.md`);
    const day = new Date().toISOString().slice(0, 10);
    await fs.writeFile(file, `# ${clean}\n\n**Date:** ${day}\n\n## Конспект\n\n## Key terms\n\n## ${CARDS_HEADING}\n\n`, { encoding: "utf8", flag: "wx" });
    return this.rel(file);
  }
}
