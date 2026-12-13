import { promises as fs } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { ApplicationDetail, ApplicationStatus, ApplicationTrack, ApplicationView, CareerCandidate, CareerDigest } from "@zaru/shared";
import { extractDeadlines } from "../jarvis/deadlineRadar.js";
import { dayKey } from "../jarvis/jarvisVault.js";
import { CAREER_DIR, SCANS_DIR } from "../jarvis/opportunityScan.js";

/**
 * Applications («отклики»): one folder per job or programme in «Карьера/Отклики/<Роль — Организация>/».
 *   Отклик.md   frontmatter (status, deadline, url…) + «## Чек-лист», «## Исследование», «## Заметки»
 *   CV.md/.pdf  the CV tailored to this application (facts only from «Обо мне/CV.md»)
 *   Письмо.md   cover / motivation letter, a short message, form answers, what to attach
 * Zaru researches and writes; the user checks and sends. Nothing is ever sent from here.
 */

export const APPLICATIONS_DIR = `${CAREER_DIR}/Отклики`;
const MAIN = "Отклик.md";
const LETTER = "Письмо.md";
const CV_MD = "CV.md";
const CV_PDF = "CV.pdf";
export const STATUSES: ApplicationStatus[] = ["found", "preparing", "ready", "sent", "interview", "rejected", "offer"];

export type CareerRunner = (job: { prompt: string; cwd: string; web: boolean }) => Promise<{ ok: boolean; text: string; error?: string }>;

const MONTHS_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];

/** «2027-01-20» → «20 января 2027»: the form the deadline radar reads. */
export function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS_GEN[(m ?? 1) - 1]} ${y}`;
}

function addDays(now: Date, days: number): string {
  return dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

function folderName(title: string, org: string): string {
  const raw = org ? `${title} — ${org}` : title;
  const cleaned = Array.from(raw.replace(/[\\/:*?"<>|#^[\]]+/g, " ").replace(/\s+/g, " ").trim()).slice(0, 80).join("").trim();
  return cleaned || "Отклик";
}

interface Front {
  type: "application";
  title: string;
  org: string;
  url?: string;
  track: ApplicationTrack;
  status: ApplicationStatus;
  /** Not «deadline»: the radar would read the frontmatter line as a second deadline. */
  apply_by?: string;
  base_cv?: string;
  created: string;
  updated: string;
  error?: string;
}

function splitNote(text: string): { front: Partial<Front>; body: string } {
  const match = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!match) return { front: {}, body: text };
  const parsed = (YAML.parse(match[1]!) ?? {}) as Partial<Front>;
  return { front: parsed, body: text.slice(match[0].length) };
}

function joinNote(front: Front, body: string): string {
  const clean = Object.fromEntries(Object.entries(front).filter(([, value]) => value !== undefined && value !== ""));
  return `---\n${YAML.stringify(clean).trim()}\n---\n${body.replace(/^\n+/, "")}`;
}

/** The text under «## heading» up to the next «## ». */
export function section(body: string, heading: string): string {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
}

export function setSection(body: string, heading: string, text: string): string {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${heading}`);
  const block = [`## ${heading}`, "", text.trim() || "—", ""];
  if (start < 0) return `${body.trimEnd()}\n\n${block.join("\n")}`;
  const end = lines.findIndex((line, index) => index > start && /^##\s/.test(line));
  return [...lines.slice(0, start), ...block, ...(end < 0 ? [] : lines.slice(end))].join("\n");
}

function tasksOf(body: string): Array<{ text: string; done: boolean }> {
  return section(body, "Чек-лист")
    .split("\n")
    .map((line) => /^\s*[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line))
    .filter((match): match is RegExpExecArray => Boolean(match))
    .map((match) => ({ text: match[2]!.trim(), done: match[1] !== " " }));
}

export class ApplicationBook {
  readonly dir: string;

  constructor(readonly managedRoot: string) {
    this.dir = path.join(managedRoot, APPLICATIONS_DIR);
  }

  private folder(id: string): string {
    const target = path.resolve(this.dir, id);
    if (path.dirname(target) !== path.resolve(this.dir)) throw new Error("Такого отклика нет.");
    return target;
  }

  rel(id: string, file = MAIN): string {
    return `${APPLICATIONS_DIR}/${id}/${file}`;
  }

  private async readMain(id: string): Promise<{ front: Front; body: string }> {
    const text = await fs.readFile(path.join(this.folder(id), MAIN), "utf8").catch(() => {
      throw new Error("Такого отклика нет.");
    });
    const { front, body } = splitNote(text);
    return {
      front: {
        type: "application",
        title: String(front.title ?? id),
        org: String(front.org ?? ""),
        ...(front.url ? { url: String(front.url) } : {}),
        track: front.track === "research" ? "research" : "work",
        status: STATUSES.includes(front.status as ApplicationStatus) ? (front.status as ApplicationStatus) : "found",
        ...(front.apply_by ? { apply_by: String(front.apply_by) } : {}),
        ...(front.base_cv ? { base_cv: String(front.base_cv) } : {}),
        created: String(front.created ?? ""),
        updated: String(front.updated ?? ""),
        ...(front.error ? { error: String(front.error) } : {})
      },
      body
    };
  }

  private async writeMain(id: string, front: Front, body: string): Promise<void> {
    await fs.writeFile(path.join(this.folder(id), MAIN), joinNote(front, body), "utf8");
  }

  async create(input: { title: string; org: string; url?: string; track: ApplicationTrack; notes?: string; deadline?: string }, now = new Date()): Promise<string> {
    await fs.mkdir(this.dir, { recursive: true });
    const base = folderName(input.title.trim(), input.org.trim());
    let id = base;
    for (let index = 2; await fs.stat(path.join(this.dir, id)).then(() => true, () => false); index += 1) id = `${base} (${index})`;
    await fs.mkdir(this.folder(id), { recursive: true });
    const front: Front = {
      type: "application",
      title: input.title.trim(),
      org: input.org.trim(),
      ...(input.url?.trim() ? { url: input.url.trim() } : {}),
      track: input.track,
      status: "found",
      ...(input.deadline ? { apply_by: input.deadline } : {}),
      created: dayKey(now),
      updated: dayKey(now)
    };
    const body = [
      `# ${input.org.trim() ? `${input.title.trim()} — ${input.org.trim()}` : input.title.trim()}`,
      "",
      "## Чек-лист",
      "",
      "- [ ] Подготовить отклик (кнопка в Zaru → Карьера)",
      "",
      "## Исследование",
      "",
      "—",
      "",
      "## Заметки",
      "",
      input.notes?.trim() || "—",
      ""
    ].join("\n");
    await this.writeMain(id, front, body);
    return id;
  }

  async ids(): Promise<string[]> {
    const entries = await fs.readdir(this.dir, { withFileTypes: true }).catch(() => []);
    const out: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory() && (await fs.stat(path.join(this.dir, entry.name, MAIN)).then(() => true, () => false))) out.push(entry.name);
    }
    return out;
  }

  async view(id: string, preparing = false): Promise<ApplicationView> {
    const { front, body } = await this.readMain(id);
    const files = (await fs.readdir(this.folder(id)).catch(() => [] as string[])).filter((name) => !name.startsWith("."));
    const brief = /^###\s+Кратко(?:\s*[—:-]\s*(.+))?\s*\n([\s\S]*?)(?=\n###\s|$)/m.exec(section(body, "Исследование"));
    const summary = [brief?.[1], brief?.[2]].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    return {
      id,
      title: front.title,
      org: front.org,
      ...(front.url ? { url: front.url } : {}),
      track: front.track,
      status: preparing ? "preparing" : front.status,
      ...(front.apply_by ? { deadline: front.apply_by } : {}),
      updated: front.updated,
      preparing,
      ...(front.error && !preparing ? { error: front.error } : {}),
      ...(summary ? { summary: summary.trim().slice(0, 300) } : {}),
      ...(front.base_cv ? { baseCv: front.base_cv } : {}),
      tasks: tasksOf(body),
      files: files.sort().map((name) => ({ name, rel: this.rel(id, name) }))
    };
  }

  async list(preparing: Set<string> = new Set()): Promise<ApplicationView[]> {
    const views = await Promise.all((await this.ids()).map((id) => this.view(id, preparing.has(id)).catch(() => undefined)));
    return views
      .filter((view): view is ApplicationView => Boolean(view))
      .sort((a, b) => STATUSES.indexOf(a.status) - STATUSES.indexOf(b.status) || (a.deadline ?? "9999").localeCompare(b.deadline ?? "9999"));
  }

  async detail(id: string, preparing = false): Promise<ApplicationDetail> {
    const view = await this.view(id, preparing);
    const { body } = await this.readMain(id);
    const read = (name: string) => fs.readFile(path.join(this.folder(id), name), "utf8").catch(() => "");
    const letter = await read(LETTER);
    return {
      ...view,
      folderRel: `${APPLICATIONS_DIR}/${id}`,
      research: section(body, "Исследование").replace(/^—$/, ""),
      notes: section(body, "Заметки").replace(/^—$/, ""),
      cv: await read(CV_MD),
      letter: section(letter, "Сопроводительное письмо"),
      message: section(letter, "Короткое сообщение"),
      answers: section(letter, "Ответы на вопросы"),
      attach: section(letter, "Что приложить")
    };
  }

  /** Frontmatter change; `clearError` drops a failure note from an earlier run. */
  async patch(id: string, change: Partial<Front>, now = new Date(), clearError = false): Promise<void> {
    const { front, body } = await this.readMain(id);
    const next: Front = { ...front, ...change, updated: dayKey(now) };
    if (clearError) delete next.error;
    await this.writeMain(id, next, body);
  }

  async editBody(id: string, edit: (body: string) => string, now = new Date()): Promise<void> {
    const { front, body } = await this.readMain(id);
    await this.writeMain(id, { ...front, updated: dayKey(now) }, edit(body));
  }

  /** Status change; «sent» adds a follow-up a week later (the radar picks it up). */
  async setStatus(id: string, status: ApplicationStatus, now = new Date()): Promise<void> {
    const { front, body } = await this.readMain(id);
    let next = body;
    if (status === "sent" && front.status !== "sent") {
      const tasks = section(body, "Чек-лист")
        .split("\n")
        .map((line) => (/^\s*[-*]\s+\[ \]\s+(?:Отправить|Подать)/i.test(line) ? line.replace("[ ]", "[x]") : line))
        .filter((line) => !/Подать до /.test(line) || /\[x\]/i.test(line))
        .join("\n");
      next = setSection(body, "Чек-лист", `${tasks}\n- [ ] Follow-up, если нет ответа: написать до ${dayWords(addDays(now, 7))}`);
      next = setSection(next, "Заметки", `${section(next, "Заметки").replace(/^—$/, "")}\n- ${dayKey(now)}: отправлено`.trim());
    }
    await this.writeMain(id, { ...front, status, updated: dayKey(now) }, next);
  }

  async toggleTask(id: string, index: number, now = new Date()): Promise<void> {
    await this.editBody(
      id,
      (body) => {
        let seen = -1;
        const lines = section(body, "Чек-лист")
          .split("\n")
          .map((line) => {
            const match = /^(\s*[-*]\s+\[)([ xX])(\]\s+.+)$/.exec(line);
            if (!match) return line;
            seen += 1;
            return seen === index ? `${match[1]}${match[2] === " " ? "x" : " "}${match[3]}` : line;
          });
        return setSection(body, "Чек-лист", lines.join("\n"));
      },
      now
    );
  }

  async addTask(id: string, text: string, now = new Date()): Promise<void> {
    await this.editBody(id, (body) => setSection(body, "Чек-лист", `${section(body, "Чек-лист").replace(/^—$/, "")}\n- [ ] ${text.trim()}`.trim()), now);
  }

  async writeFile(id: string, name: string, data: string | Buffer): Promise<void> {
    await fs.writeFile(path.join(this.folder(id), name), data);
  }

  absolute(id: string, name = MAIN): string {
    return path.join(this.folder(id), name);
  }
}

// ---- Digest for «Сегодня» and the morning brief ----------------------------------------

function daysFrom(now: Date, day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((new Date(y!, m! - 1, d!).getTime() - start) / 86_400_000);
}

const DONE: ApplicationStatus[] = ["sent", "interview", "rejected", "offer"];

export function careerDigest(applications: ApplicationView[], newFinds: number, now: Date): CareerDigest {
  const name = (item: ApplicationView) => ({ id: item.id, title: item.title, org: item.org });
  const due = applications
    .filter((item) => item.deadline && !DONE.includes(item.status))
    .map((item) => ({ ...name(item), deadline: item.deadline!, days: daysFrom(now, item.deadline!) }))
    .filter((item) => item.days >= -3 && item.days <= 21)
    .sort((a, b) => a.days - b.days);
  const followUps = applications
    .filter((item) => item.status === "sent" || item.status === "interview")
    .flatMap((item) => {
      const task = item.tasks.find((entry) => !entry.done && /^Follow-up/i.test(entry.text));
      const date = task ? extractDeadlines(`- [ ] ${task.text}`, now)[0]?.due : undefined;
      return date ? [{ ...name(item), days: daysFrom(now, date) }] : [];
    })
    .filter((item) => item.days <= 2);
  return {
    ready: applications.filter((item) => item.status === "ready").map((item) => ({ ...name(item), ...(item.deadline ? { deadline: item.deadline } : {}) })),
    due,
    followUps,
    preparing: applications.filter((item) => item.preparing || item.status === "preparing").length,
    interviews: applications.filter((item) => item.status === "interview").length,
    newFinds
  };
}

function whenWords(days: number): string {
  if (days < 0) return `просрочено на ${-days} дн.`;
  if (days === 0) return "сегодня";
  if (days === 1) return "завтра";
  return `через ${days} дн.`;
}

/** A few lines for the morning brief; empty when there is nothing to say. */
export function careerBriefText(digest: CareerDigest): string {
  const label = (item: { title: string; org: string }) => (item.org ? `${item.title} — ${item.org}` : item.title);
  const lines: string[] = [];
  for (const item of digest.due.filter((entry) => entry.days <= 7).slice(0, 4)) lines.push(`- Срок подачи ${whenWords(item.days)}: ${label(item)}`);
  for (const item of digest.ready.filter((entry) => !digest.due.some((due) => due.id === entry.id && due.days <= 7)).slice(0, 3)) {
    lines.push(`- Готово к отправке: ${label(item)}`);
  }
  for (const item of digest.followUps.slice(0, 3)) lines.push(`- Follow-up ${whenWords(item.days)}: ${label(item)}`);
  if (digest.interviews) lines.push(`- Интервью в работе: ${digest.interviews}`);
  if (digest.newFinds && !lines.length) lines.push(`- Новых находок из скана: ${digest.newFinds} — Zaru → Карьера`);
  return lines.length ? `**Карьера**\n${lines.join("\n")}` : "";
}

// ---- Candidates from the weekly scans ---------------------------------------------------

export async function candidatesFromScans(managedRoot: string, known: Array<{ title: string; org: string }>): Promise<CareerCandidate[]> {
  const dir = path.join(managedRoot, SCANS_DIR);
  const names = (await fs.readdir(dir).catch(() => [] as string[])).filter((name) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(name)).sort().reverse().slice(0, 6);
  const taken = new Set(known.map((item) => `${item.title}|${item.org}`.toLowerCase()));
  const out: CareerCandidate[] = [];
  for (const name of names) {
    const text = await fs.readFile(path.join(dir, name), "utf8").catch(() => "");
    let track: ApplicationTrack = "work";
    const blocks = text.split(/^(?=##\s)/m);
    for (const block of blocks) {
      if (/^##\s+Новое/.test(block)) track = /research|программ|исследов/i.test(block.split("\n")[0]!) ? "research" : "work";
      else continue;
      for (const item of block.split(/^(?=###\s)/m).slice(1)) {
        const head = /^###\s+(.+)$/m.exec(item)?.[1]?.trim() ?? "";
        const [title, ...rest] = head.split(/\s+—\s+/);
        const org = rest.join(" — ").trim();
        const key = `${title}|${org}`.toLowerCase();
        if (!title || taken.has(key)) continue;
        taken.add(key);
        const field = (label: string) => new RegExp(`^-\\s*${label}:\\s*(.+)$`, "mi").exec(item)?.[1]?.trim();
        const url = /https?:\/\/[^\s)>\]]+/.exec(field("Ссылка") ?? "")?.[0];
        const why = field("Почему подходит");
        const due = field("Подать до");
        out.push({
          key: `${name}#${out.length}`,
          title: title.trim(),
          org,
          track,
          from: `${SCANS_DIR}/${name}`,
          ...(url ? { url } : {}),
          ...(due ? { deadline: due } : {}),
          ...(why ? { why: why.slice(0, 300) } : {})
        });
      }
    }
  }
  return out;
}

// ---- The «Подготовить отклик» pipeline --------------------------------------------------

async function readVault(managedRoot: string, rel: string, max: number): Promise<string> {
  const text = await fs.readFile(path.join(managedRoot, rel), "utf8").catch(() => "");
  const body = text.replace(/^---\n[\s\S]*?\n---\n?/, "").trim();
  return body.length > max ? `${body.slice(0, max)}\n…` : body;
}

export function researchPrompt(input: { title: string; org: string; url?: string; notes: string; profile: string; rules: string; today: string }): string {
  return [
    `Сегодня ${input.today}. Изучи возможность для пользователя перед подачей. Пиши по-русски, названия — как в оригинале.`,
    "Используй WebSearch и WebFetch: открой само объявление, сайт организации, страницу команды или лаборатории, свежие новости. Ничего не отправляй.",
    "",
    `Позиция: ${input.title}`,
    `Организация: ${input.org || "(не указана)"}`,
    `Ссылка: ${input.url || "(нет — найди объявление поиском)"}`,
    input.notes ? `Что известно:\n${input.notes}` : "",
    "",
    "## Правила пользователя (статус, ограничения)",
    input.rules || "(нет)",
    "",
    "## Профиль",
    input.profile || "(нет)",
    "",
    "Ответь ТОЛЬКО markdown без вступления, разделами «###»:",
    "### Кратко — 2–3 предложения: что это, стоит ли подаваться, главное условие.",
    "### Организация — чем занимается, продукт или исследования, размер, кто руководит командой или группой (имена, если публичны).",
    "### Что ищут — требования и обязанности по пунктам; отметь, что обязательно, а что плюс.",
    "### Совпадение — какие проекты и опыт пользователя прямо отвечают на требования; честные пробелы и как их закрыть до подачи.",
    "### Можно ли подаваться — объявление живое? подходят ли курс, страна, гражданство, стипендия и виза пользователя (см. правила и профиль).",
    "### Как подавать — куда и как (форма, email, DM), какие документы, что написать в теме письма, вопросы анкеты, если видны.",
    "### Что спросить — 2–4 вопроса работодателю или программе.",
    "### Источники — ссылки, которые открыл.",
    "Предпоследней строкой: «ПОЗИЦИЯ: <точное название роли> | <организация>» как в объявлении.",
    "Последней строкой отдельно: «СРОК: ГГГГ-ММ-ДД» или «СРОК: нет».",
    "Не выдумывай. Если не открылось — так и напиши."
  ].filter((line) => line !== undefined).join("\n");
}

export function parseResearch(text: string): { research: string; deadline?: string; position?: { title: string; org: string } } {
  let research = text.trim().replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, "$1").trim();
  const due = /^\s*СРОК:\s*(\d{4}-\d{2}-\d{2})\s*$/im.exec(research)?.[1];
  const found = /^\s*ПОЗИЦИЯ:\s*(.+?)\s*\|\s*(.*?)\s*$/im.exec(research);
  research = research.replace(/^\s*(?:СРОК|ПОЗИЦИЯ):.*$/gim, "").trim();
  const position = found && found[1] && !/^нет$/i.test(found[1]) ? { title: found[1].slice(0, 120), org: (found[2] ?? "").slice(0, 120) } : undefined;
  return { research, ...(due ? { deadline: due } : {}), ...(position ? { position } : {}) };
}

/** Title of an application made from a bare link or pasted text; the research fills in the real one. */
export const UNKNOWN_TITLE = "Вакансия по ссылке";

export interface ApplyCommand {
  url?: string;
  title: string;
  org: string;
  notes: string;
  track: ApplicationTrack;
}

/**
 * «подготовь отклик https://…», «отклик на стажировку в X: <текст объявления>», «собери заявку на …».
 * Returns null when it is the command but nothing to work with, undefined when it is not the command.
 */
export function parseApplyCommand(text: string): ApplyCommand | null | undefined {
  const match = /^(?:зару[,\s]+)?(?:(?:подготовь|сделай|собери|готовь|напиши)\s+(?:мне\s+)?(?:отклик|заявку|аппликацию)|отклик(?=\s+на\s))(?:\s+на)?[\s:—-]*([\s\S]*)$/i.exec(text.trim());
  if (!match) return undefined;
  let rest = (match[1] ?? "").trim();
  const url = /https?:\/\/[^\s<>«»"']+/i.exec(rest)?.[0]?.replace(/[).,;!?]+$/, "");
  if (url) rest = rest.replace(url, " ").replace(/\s+([,.;:])/g, "$1").trim().replace(/^[\s:—.,;!?-]+|[\s:—.,;!?-]+$/g, "");
  if (!url && rest.length < 3) return null;
  const track: ApplicationTrack = /research|исследоват|лаборатор|\blab\b|summer (?:school|program)|программ|phd|reu\b|научн/i.test(rest) ? "research" : "work";
  // A short one-liner names the role («стажировку AI в Kroi»); a long paste is the listing itself.
  const oneLine = rest && !rest.includes("\n") && rest.length <= 120 ? rest.replace(/^(?:вакансию|стажировку|позицию|программу)\s+/i, "") : "";
  const split = oneLine ? /^(.+?)\s+(?:—|-|в|at|@)\s+(.+)$/i.exec(oneLine) : null;
  const host = url ? new URL(url).hostname.replace(/^www\./, "").replace(/^(?:jobs|careers|apply|boards)\./, "") : "";
  return {
    ...(url ? { url } : {}),
    title: split?.[1]?.trim() || oneLine || UNKNOWN_TITLE,
    org: split?.[2]?.trim() || (oneLine ? "" : host),
    notes: oneLine ? "" : rest ? `Текст объявления (прислан пользователем):\n${rest.slice(0, 6000)}` : "",
    track
  };
}

export function writePrompt(input: { title: string; org: string; track: ApplicationTrack; research: string; masterCv: string; profile: string; versions: string[]; notes: string }): string {
  const letterKind = input.track === "research" ? "мотивационное письмо (motivation letter / statement of purpose)" : "сопроводительное письмо (cover letter)";
  return [
    `Подготовь пакет для отклика на «${input.title}» (${input.org || "организация не указана"}).`,
    "",
    "## Факты обо мне (единственный источник; при расхождении верно это)",
    input.masterCv,
    "",
    "## Профиль (дополнительно)",
    input.profile,
    "",
    "## Исследование вакансии",
    input.research,
    input.notes ? `\n## Заметки пользователя\n${input.notes}` : "",
    "",
    "## Готовые версии CV в PDF",
    input.versions.map((name) => `- ${name}`).join("\n") || "- (нет)",
    "",
    "Правила:",
    "- Только факты из «Факты обо мне». Не придумывай цифры, пользователей, результаты, технологии, даты. GPA 4.8/5.",
    "- Статус проектов честно: deployed / working prototype / in development, если это следует из фактов.",
    "- CV на английском, одна страница: контакты из фактов (без телефона), образование, 3–5 самых релевантных проектов и мест работы под требования, навыки под вакансию, языки и тесты. Не включай нерелевантное ради объёма.",
    `- ${letterKind} на английском, 180–300 слов, конкретно под организацию: 1–2 факта о них из исследования, 2–3 моих доказательства под их требования, доступность (часы, часовой пояс и город из профиля).`,
    "- Короткое сообщение: 3–6 строк для email/DM/LinkedIn, по-английски, с темой письма, если подача по email.",
    "- Ответы на вопросы анкеты: если в исследовании есть вопросы; иначе ответы на типовые «Why us / Why you / Availability».",
    "",
    "Ответ строго в этом формате, маркеры на отдельных строках, без текста вне блоков:",
    "=== БАЗА ===",
    "имя файла из «Готовые версии CV», ближе всего к этой вакансии",
    "=== CV ===",
    "markdown CV: «# Имя Фамилия» (из фактов), строка контактов, затем «## …» разделы, пункты «- …»",
    "=== ПИСЬМО ===",
    "текст письма",
    "=== КОРОТКОЕ ===",
    "текст сообщения",
    "=== АНКЕТА ===",
    "вопрос — ответ, по пунктам",
    "=== ПРИЛОЖИТЬ ===",
    "что приложить и где взять, по пунктам «- …» (транскрипт, рекомендации, видео, ссылки на GitHub/демо)",
    "=== ЧЕК-ЛИСТ ===",
    "3–8 шагов до отправки, по одному на строку «- …», начиная с «Проверить CV и письмо». Не включай шаг про срок подачи — его добавлю сам.",
    "=== КОНЕЦ ==="
  ].join("\n");
}

export interface PackageParts {
  base?: string;
  cv: string;
  letter: string;
  message: string;
  answers: string;
  attach: string;
  checklist: string[];
}

export function parsePackage(text: string): PackageParts {
  const block = (marker: string) => {
    const match = new RegExp(`^===\\s*${marker}\\s*===\\s*$\\n([\\s\\S]*?)(?=^===\\s*[А-ЯЁA-Z-]+\\s*===\\s*$|(?![\\s\\S]))`, "m").exec(text);
    return match?.[1]?.trim() ?? "";
  };
  const cv = block("CV").replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, "$1").trim();
  if (!cv) throw new Error("Модель не вернула CV.");
  const base = block("БАЗА").split("\n")[0]?.replace(/[`*]/g, "").trim();
  return {
    ...(base ? { base } : {}),
    cv,
    letter: block("ПИСЬМО"),
    message: block("КОРОТКОЕ"),
    answers: block("АНКЕТА"),
    attach: block("ПРИЛОЖИТЬ"),
    checklist: block("ЧЕК-ЛИСТ")
      .split("\n")
      .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*(?:\[[ xX]\]\s*)?/, "").trim())
      .filter(Boolean)
      .slice(0, 10)
  };
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

/** A one-page CV in print HTML (A4), from the CV markdown. */
export function cvHtml(markdown: string): string {
  const out: string[] = [];
  // Open list depth: 0 none, 1 top-level, 2 nested (an indented «- …» under a bullet).
  let depth = 0;
  const closeTo = (level: number) => {
    while (depth > level) {
      out.push(depth === 2 ? "</ul>" : "</li></ul>");
      depth -= 1;
    }
  };
  for (const raw of markdown.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      closeTo(0);
      continue;
    }
    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^(\s*)[-*•]\s+(.+)$/.exec(line);
    if (heading) {
      closeTo(0);
      out.push(`<h${heading[1]!.length}>${inline(heading[2]!)}</h${heading[1]!.length}>`);
    } else if (bullet) {
      const nested = bullet[1]!.replace(/\t/g, "  ").length >= 2 && depth >= 1;
      if (nested) {
        if (depth === 1) {
          out.push('<ul class="sub">');
          depth = 2;
        }
        out.push(`<li>${inline(bullet[2]!)}</li>`);
      } else {
        closeTo(1);
        if (depth === 0) {
          out.push("<ul>");
          depth = 1;
        } else out.push("</li>");
        out.push(`<li>${inline(bullet[2]!)}`);
      }
    } else {
      closeTo(0);
      out.push(`<p>${inline(line.trim())}</p>`);
    }
  }
  closeTo(0);
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
@page { size: A4; margin: 14mm 15mm; }
body { font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; font-size: 10.5pt; line-height: 1.38; color: #16181d; margin: 0; }
h1 { font-size: 20pt; margin: 0 0 2pt; letter-spacing: -0.01em; }
h1 + p { color: #4a5160; margin: 0 0 8pt; }
h2 { font-size: 10.5pt; text-transform: uppercase; letter-spacing: 0.08em; color: #1f5f8b; border-bottom: 1px solid #d5dbe3; padding-bottom: 2pt; margin: 11pt 0 5pt; }
h3 { font-size: 10.5pt; margin: 6pt 0 2pt; }
p { margin: 2pt 0; }
ul { margin: 2pt 0 4pt; padding-left: 14pt; }
li { margin: 1.5pt 0; }
ul.sub { margin: 1pt 0 2pt; padding-left: 12pt; list-style: circle; color: #2b3038; }
a { color: #1f5f8b; text-decoration: none; }
</style></head><body>${out.join("\n")}</body></html>`;
}

export async function cvVersions(managedRoot: string): Promise<string[]> {
  return (await fs.readdir(path.join(managedRoot, "Обо мне", "CV")).catch(() => [] as string[])).filter((name) => name.endsWith(".pdf")).sort();
}

/** Research → tailored CV → letters → checklist, written into the application folder. */
export async function prepareApplication(input: {
  book: ApplicationBook;
  id: string;
  run: CareerRunner;
  workDir: string;
  renderPdf?: ((html: string) => Promise<Buffer>) | undefined;
  now: Date;
}): Promise<{ deadline?: string; pdf: boolean }> {
  const { book, id, now } = input;
  const root = book.managedRoot;
  const detail = await book.detail(id);
  const [profile, rules, masterCv, versions] = await Promise.all([
    readVault(root, "Обо мне/Профиль.md", 6000),
    readVault(root, `${CAREER_DIR}/Критерии поиска.md`, 4000),
    readVault(root, "Обо мне/CV.md", 12_000),
    cvVersions(root)
  ]);
  if (!masterCv) throw new Error("Нет заметки «Обо мне/CV.md» — из неё берутся факты для CV.");
  await fs.mkdir(input.workDir, { recursive: true });
  await book.patch(id, { status: "preparing" }, now, true);

  const researched = await input.run({
    prompt: researchPrompt({ title: detail.title, org: detail.org, ...(detail.url ? { url: detail.url } : {}), notes: detail.notes, profile, rules, today: dayKey(now) }),
    cwd: input.workDir,
    web: true
  });
  if (!researched.ok || !researched.text.trim()) throw new Error(researched.error ?? "Исследование не вернуло ответа.");
  const { research, deadline: foundDeadline, position } = parseResearch(researched.text);
  // Made from a bare link or pasted text: take the real role and organization from the research.
  if (position && detail.title === UNKNOWN_TITLE) {
    await book.patch(id, { title: position.title, org: position.org || detail.org }, now);
    detail.title = position.title;
    detail.org = position.org || detail.org;
  }
  const deadline = detail.deadline ?? (foundDeadline && foundDeadline >= dayKey(now) ? foundDeadline : undefined);
  await book.editBody(id, (body) => setSection(body, "Исследование", research.replace(/^###\s+/gm, "### ")), now);

  const written = await input.run({
    prompt: writePrompt({ title: detail.title, org: detail.org, track: detail.track, research, masterCv, profile, versions, notes: detail.notes }),
    cwd: input.workDir,
    web: false
  });
  if (!written.ok || !written.text.trim()) throw new Error(written.error ?? "Модель не написала CV и письмо.");
  const parts = parsePackage(written.text);

  await book.writeFile(id, CV_MD, `${parts.cv}\n`);
  const letterDoc = [
    `# Письмо — ${detail.title}${detail.org ? ` — ${detail.org}` : ""}`,
    "",
    "> Черновик от Zaru. Проверь факты, поправь тон и отправь сам.",
    "",
    "## Сопроводительное письмо",
    "",
    parts.letter || "—",
    "",
    "## Короткое сообщение",
    "",
    parts.message || "—",
    "",
    "## Ответы на вопросы",
    "",
    parts.answers || "—",
    "",
    "## Что приложить",
    "",
    parts.attach || "—",
    ""
  ].join("\n");
  await book.writeFile(id, LETTER, letterDoc);
  let pdf = false;
  if (input.renderPdf) {
    const buffer = await input.renderPdf(cvHtml(parts.cv)).catch(() => undefined);
    if (buffer) {
      await book.writeFile(id, CV_PDF, buffer);
      pdf = true;
    }
  }

  const steps = [
    ...parts.checklist.map((step) => `- [ ] ${step}`),
    ...(deadline ? [`- [ ] Подать до ${dayWords(deadline)}`] : []),
    "- [ ] Отправить (сам) и отметить «Отправлено» в Zaru"
  ];
  await book.editBody(
    id,
    (body) => {
      const done = section(body, "Чек-лист")
        .split("\n")
        .filter((line) => /^\s*[-*]\s+\[[xX]\]/.test(line) && !/Подготовить отклик/.test(line));
      return setSection(body, "Чек-лист", [...done, ...steps].join("\n"));
    },
    now
  );
  await book.patch(id, { status: "ready", ...(deadline ? { apply_by: deadline } : {}), ...(parts.base ? { base_cv: parts.base } : {}) }, now, true);
  return { ...(deadline ? { deadline } : {}), pdf };
}
