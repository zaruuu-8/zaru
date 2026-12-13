import { promises as fs } from "node:fs";
import path from "node:path";
import { dayKey } from "./jarvisVault.js";

/**
 * Weekly opportunity scan: a Claude run with web search reads the user's criteria, profile and
 * trackers (from the vault, passed in the prompt) and writes the strong new fits to
 * «Карьера/Сканы/YYYY-MM-DD.md». Nothing is sent or applied to; the user decides.
 */

export const CAREER_DIR = "Карьера";
export const SCANS_DIR = `${CAREER_DIR}/Сканы`;
export const CRITERIA_NOTE = `${CAREER_DIR}/Критерии поиска.md`;
const TRACKER_PREFIX = "Трекер — ";
const PROFILE_NOTES = ["Обо мне/Профиль.md", "Обо мне/CV.md"];

export type ScanRunner = (prompt: string, cwd: string) => Promise<{ ok: boolean; text: string; error?: string }>;

export interface ScanContext {
  criteria: string;
  profile: string;
  trackers: Array<{ name: string; text: string }>;
  /** «### …» headings of recent scans, so the same find is not offered twice. */
  surfaced: string[];
}

export interface ScanResult {
  /** Path inside the managed folder, e.g. «Карьера/Сканы/2026-12-14.md». */
  rel: string;
  fresh: number;
  summary: string;
}

function stripFrontmatter(text: string): string {
  return text.replace(/^---\n[\s\S]*?\n---\n?/, "").trim();
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n…(обрезано)` : text;
}

async function readText(file: string): Promise<string> {
  return stripFrontmatter(await fs.readFile(file, "utf8").catch(() => ""));
}

export async function readScanContext(managedRoot: string): Promise<ScanContext> {
  const careerDir = path.join(managedRoot, CAREER_DIR);
  const criteria = await readText(path.join(managedRoot, CRITERIA_NOTE));
  const profile = (await Promise.all(PROFILE_NOTES.map((rel) => readText(path.join(managedRoot, rel)))))
    .map((text, index) => (text ? `### ${PROFILE_NOTES[index]}\n${clip(text, 6000)}` : ""))
    .filter(Boolean)
    .join("\n\n");
  const names = (await fs.readdir(careerDir).catch(() => [] as string[]))
    .filter((name) => name.startsWith(TRACKER_PREFIX) && name.endsWith(".md"))
    .sort();
  const trackers = [];
  for (const name of names) trackers.push({ name: name.replace(/\.md$/, ""), text: clip(await readText(path.join(careerDir, name)), 12_000) });
  const scans = (await fs.readdir(path.join(managedRoot, SCANS_DIR)).catch(() => [] as string[]))
    .filter((name) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(name))
    .sort()
    .slice(-8);
  const surfaced: string[] = [];
  for (const name of scans) {
    const text = await readText(path.join(managedRoot, SCANS_DIR, name));
    for (const match of text.matchAll(/^###\s+(.+)$/gm)) surfaced.push(`${match[1]!.trim()} (${name.slice(0, 10)})`);
  }
  return { criteria, profile, trackers, surfaced };
}

export function scanPrompt(context: ScanContext, now: Date): string {
  const today = dayKey(now);
  return [
    `Сегодня ${today}. Ты — карьерный разведчик пользователя. Найди в интернете НОВЫЕ сильные возможности по его критериям и перепроверь те, что уже в трекерах.`,
    "Используй WebSearch и WebFetch. Открывай оригинальные объявления, а не только агрегаторы. Ничего не отправляй и нигде не регистрируйся.",
    "Работай основательно, это один запуск в неделю: сделай не меньше 20 поисков по разным формулировкам и площадкам (официальные сайты, Wellfound, LinkedIn, n8n Community, университетские страницы программ).",
    "Перепроверку делай для КАЖДОЙ активной позиции трекеров: если ссылки в трекере нет, найди объявление поиском по названию и организации и открой его. «Не открывал» — не ответ; «не удалось проверить» пиши только после попытки.",
    "Находку включай, только если открыл её страницу сам.",
    "",
    "## Критерии (пишет пользователь)",
    context.criteria || "(заметки с критериями нет — ищи AI-работу удалённо и research-стажировки по биологии/AI для студента 1 курса из Венгрии)",
    "",
    "## Профиль",
    context.profile || "(профиля нет)",
    "",
    ...context.trackers.flatMap((tracker) => [`## ${tracker.name}`, tracker.text, ""]),
    "## Уже предлагалось в прошлых сканах (не повторяй)",
    context.surfaced.length ? context.surfaced.map((line) => `- ${line}`).join("\n") : "- (пока ничего)",
    "",
    "## Формат ответа",
    "Ответь ТОЛЬКО markdown-заметкой на русском (названия ролей и программ — как в оригинале), без вступлений:",
    "## Итог",
    "1–3 предложения: сколько нового, что подать первым, ближайшие сроки.",
    "## Новое — AI-работа",
    "## Новое — Research и программы",
    "В каждом разделе до 8 находок, только сильные. Каждая находка:",
    "### Роль — Организация",
    "- Ссылка: оригинальный URL",
    "- Формат и часовой пояс: …",
    "- Оплата: …",
    "- Подать до: дата словами, например «15 января 2027», или «не указан»",
    "- Требования: …",
    "- Почему подходит: 1–2 предложения про конкретный опыт пользователя",
    "- Что неясно: …",
    "Если сильного нового нет — так и напиши в разделе одной строкой.",
    "## Перепроверка трекеров",
    "По одной строке на активную позицию из трекеров: «- Название — открыто / закрыто / не удалось проверить: коротко». Не больше 15 строк.",
    "## Отсеяно",
    "2–4 строки: что нашёл, но отбросил, и почему.",
    "",
    "Последней строкой отдельно: «НОВЫХ: N», где N — число находок в двух разделах «Новое».",
    "Не выдумывай: если объявление не удалось открыть, не выдавай его за проверенное."
  ].join("\n");
}

export function parseScan(text: string): { body: string; fresh: number; summary: string } {
  let body = text.trim().replace(/^```(?:markdown|md)?\n([\s\S]*?)\n```$/i, "$1").trim();
  const count = /^\s*НОВЫХ:\s*(\d+)\s*$/im.exec(body);
  const headings = [...body.matchAll(/^##\s+Новое[\s\S]*?(?=^##\s|(?![\s\S]))/gm)].map((match) => (match[0].match(/^###\s+/gm) ?? []).length);
  const fresh = count ? Number(count[1]) : headings.reduce((sum, value) => sum + value, 0);
  body = body.replace(/^\s*НОВЫХ:\s*\d+\s*$/im, "").trim();
  const summary = /^##\s+Итог\s*\n+([\s\S]*?)(?=\n##\s|$)/m.exec(body)?.[1]?.trim().replace(/\s+/g, " ").slice(0, 400) ?? "";
  return { body, fresh, summary };
}

/** Monday from 9:00, at most once in 5 days. */
export function scanDue(now: Date, lastDay: string | undefined): boolean {
  if (now.getDay() !== 1 || now.getHours() < 9) return false;
  if (!lastDay) return true;
  const last = new Date(`${lastDay}T00:00:00`).getTime();
  return now.getTime() - last >= 5 * 86_400_000;
}

async function freeName(dir: string, day: string): Promise<string> {
  for (let index = 1; ; index += 1) {
    const name = index === 1 ? `${day}.md` : `${day} (${index}).md`;
    const taken = await fs.stat(path.join(dir, name)).then(() => true, () => false);
    if (!taken) return name;
  }
}

export async function runOpportunityScan(input: { managedRoot: string; workDir: string; now: Date; run: ScanRunner }): Promise<ScanResult> {
  const context = await readScanContext(input.managedRoot);
  await fs.mkdir(input.workDir, { recursive: true });
  const result = await input.run(scanPrompt(context, input.now), input.workDir);
  if (!result.ok || !result.text.trim()) throw new Error(result.error ?? "Поиск не вернул ответа.");
  const parsed = parseScan(result.text);
  const dir = path.join(input.managedRoot, SCANS_DIR);
  await fs.mkdir(dir, { recursive: true });
  const day = dayKey(input.now);
  const name = await freeName(dir, day);
  const note = [
    "---",
    "type: opportunity-scan",
    `date: ${day}`,
    `new: ${parsed.fresh}`,
    "---",
    `# Скан возможностей — ${day}`,
    "",
    `> Сделал Zaru по [[${path.basename(input.managedRoot)}/${CRITERIA_NOTE.replace(/\.md$/, "")}|критериям]]. Ничего не отправлено: решаешь и подаёшь сам. Ссылки и статусы проверены моделью в интернете; перед подачей открой оригинал.`,
    "",
    parsed.body,
    ""
  ].join("\n");
  await fs.writeFile(path.join(dir, name), note, "utf8");
  return { rel: `${SCANS_DIR}/${name}`, fresh: parsed.fresh, summary: parsed.summary };
}
