import fs from "node:fs/promises";
import path from "node:path";
import type { EngineHub } from "../engines/hub.js";
import { AREAS, STATUSES, type Area, type ProjectArchive, type ProjectCard } from "./projectArchive.js";
import {
  SCAN_PROMPT,
  UPDATE_PROMPT,
  bullets,
  checklist,
  expandHome,
  folderChanges,
  folderDigest,
  parseScan,
  parseUpdate,
  tildePath
} from "./projectScan.js";

export interface ProjectDeps {
  archive: ProjectArchive;
  hub: EngineHub;
  /** Scratch folder for model runs (never the project folder: the model gets no tools here). */
  workRoot: string;
  now?: () => Date;
}

/** Per-folder fingerprints, kept in one frontmatter field. */
function fingerprints(card: ProjectCard): Record<string, string> {
  try {
    const value = JSON.parse(card.fingerprint ?? "{}") as unknown;
    return value && typeof value === "object" ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

async function ask(deps: ProjectDeps, prompt: string, reason: string): Promise<{ text: string; model: string }> {
  const cwd = path.join(deps.workRoot, "projects");
  await fs.mkdir(cwd, { recursive: true });
  // One turn, no tools: everything the model needs is already in the prompt.
  const result = await deps.hub.run(
    { kind: "chat", complexity: 2, reason },
    { prompt, cwd, access: "none", timeoutMs: 4 * 60_000, maxTurns: 1 }
  );
  if (!result.ok) throw new Error(result.error ?? "Модель не ответила.");
  return { text: result.text, model: result.model.label };
}

/**
 * «Подключи папку ~/x как проект Y»: reads the folder locally, asks a model once and files the card.
 * A folder already linked to a project refreshes that card; a name that matches a project adds the
 * folder to it.
 */
export async function connectFolder(
  folder: string,
  deps: ProjectDeps,
  hint: { name?: string; area?: Area } = {}
): Promise<{ card: ProjectCard; created: boolean; model: string }> {
  const now = deps.now?.() ?? new Date();
  const root = expandHome(folder);
  const digest = await folderDigest(root);
  const linked = await deps.archive.byFolder(root);
  const named = !linked && hint.name ? await deps.archive.find(hint.name) : undefined;
  const target = linked ?? named;

  const hints = [
    hint.name ? `Пользователь называет проект: «${hint.name}».` : "",
    hint.area ? `Сфера по словам пользователя: ${hint.area} (${AREAS[hint.area]}).` : "",
    target ? `Это папка уже известного проекта «${target.name}» (${target.summary}).` : ""
  ]
    .filter(Boolean)
    .join("\n");
  const { text, model } = await ask(deps, `${SCAN_PROMPT}\n\n${hints}\n\n${digest.text}`, "project card");
  const scanned = parseScan(text, hint.name ?? path.basename(root));
  const prints = { ...(target ? fingerprints(target) : {}), [digest.folder]: digest.fingerprint };

  if (target && !linked) {
    // Another folder of a known project: keep its card, note the new folder.
    const card = await deps.archive.save(
      { ...target, folders: [...new Set([...target.folders, digest.folder])], fingerprint: JSON.stringify(prints) },
      {},
      now
    );
    await deps.archive.addLine(card.slug, "Что нового", `подключена папка \`${digest.folder}\`: ${scanned.summary}`, now);
    return { card, created: false, model };
  }

  const card = await deps.archive.save(
    {
      ...(target ? { slug: target.slug } : {}),
      name: target?.name ?? hint.name ?? scanned.name,
      area: hint.area ?? target?.area ?? scanned.area,
      status: target?.status ?? scanned.status,
      summary: scanned.summary,
      aliases: [...new Set([...(target?.aliases ?? []), ...scanned.aliases, ...(hint.name && scanned.name !== hint.name ? [scanned.name] : [])])].slice(0, 8),
      folders: [...new Set([...(target?.folders ?? []), digest.folder])],
      links: target?.links ?? [],
      tags: [...new Set([...(target?.tags ?? []), ...scanned.tags])].slice(0, 8),
      fingerprint: JSON.stringify(prints)
    },
    {
      Суть: scanned.essence || "—",
      Состояние: scanned.state || "—",
      "Следующие шаги": checklist(scanned.nextSteps),
      ...(scanned.decisions.length ? { Решения: bullets(scanned.decisions) } : {})
    },
    now
  );
  await deps.archive.addLine(card.slug, "Что нового", target ? "карточка пересобрана по папке" : `карточка создана по папке \`${digest.folder}\``, now);
  return { card, created: !target, model };
}

/** A project without a folder (an idea, a project living in ChatGPT or on paper). */
export async function addProject(
  deps: ProjectDeps,
  input: { name: string; area?: Area; summary?: string; link?: string }
): Promise<ProjectCard> {
  const existing = await deps.archive.find(input.name);
  if (existing) return existing;
  const now = deps.now?.() ?? new Date();
  const card = await deps.archive.save(
    {
      name: input.name,
      area: input.area ?? "other",
      status: "active",
      summary: input.summary ?? "",
      aliases: [],
      folders: [],
      links: input.link ? [input.link] : [],
      tags: []
    },
    {},
    now
  );
  await deps.archive.addLine(card.slug, "Что нового", "проект добавлен", now);
  return card;
}

/**
 * Night refresh of one project: only folders whose fingerprint changed cost a model call.
 * Returns the "what's new" line, or undefined when nothing changed.
 */
export async function refreshProject(card: ProjectCard, deps: ProjectDeps): Promise<string | undefined> {
  const now = deps.now?.() ?? new Date();
  const prints = fingerprints(card);
  const changes: string[] = [];
  const next = { ...prints };
  for (const folder of card.folders) {
    const exists = await fs.stat(expandHome(folder)).then((stat) => stat.isDirectory()).catch(() => false);
    if (!exists) continue;
    const change = await folderChanges(folder, prints[tildePath(expandHome(folder))] ?? prints[folder]);
    if (!change) continue;
    next[tildePath(expandHome(folder))] = change.fingerprint;
    // A first fingerprint (card made by hand) is a baseline, not news.
    if (prints[folder] || prints[tildePath(expandHome(folder))]) changes.push(change.text);
  }
  if (JSON.stringify(next) !== JSON.stringify(prints)) await deps.archive.patch(card.slug, { fingerprint: JSON.stringify(next) });
  if (!changes.length) return undefined;

  const current = await deps.archive.read(card.slug);
  if (!current) return undefined;
  const brief = [
    `Проект: ${card.name} (${AREAS[card.area]}, ${STATUSES[card.status]})`,
    `Описание: ${card.summary}`,
    `Состояние: ${current.sections.get("Состояние") ?? "—"}`,
    `Следующие шаги:\n${current.sections.get("Следующие шаги") ?? "—"}`
  ].join("\n");
  const { text } = await ask(deps, `${UPDATE_PROMPT}\n\nКарточка:\n${brief}\n\nИзменения:\n${changes.join("\n\n")}`, "project update");
  const update = parseUpdate(text);
  if (update.state || update.nextSteps || update.summary) {
    const latest = (await deps.archive.read(card.slug))!.card;
    await deps.archive.save(
      { ...latest, ...(update.summary ? { summary: update.summary } : {}) },
      {
        ...(update.state ? { Состояние: update.state } : {}),
        ...(update.nextSteps ? { "Следующие шаги": checklist(update.nextSteps) } : {})
      },
      now
    );
  }
  if (update.whatsNew) await deps.archive.addLine(card.slug, "Что нового", update.whatsNew, now);
  return update.whatsNew || undefined;
}

/** Every active project with folders, at most `limit` model calls. */
export async function refreshProjects(
  deps: ProjectDeps,
  limit = 8
): Promise<Array<{ name: string; news: string }>> {
  const updates: Array<{ name: string; news: string }> = [];
  for (const card of await deps.archive.list()) {
    if (updates.length >= limit) break;
    if (card.archived || !card.folders.length || card.status === "idea") continue;
    const news = await refreshProject(card, deps).catch(() => undefined);
    if (news) updates.push({ name: card.name, news });
  }
  return updates;
}

/** "что по проекту X": the card's key parts, read locally (no model). */
export async function projectBrief(archive: ProjectArchive, card: ProjectCard): Promise<string> {
  const current = await archive.read(card.slug);
  const sections = current?.sections ?? new Map<string, string>();
  const news = (sections.get("Что нового") ?? "").split("\n").filter((line) => line.startsWith("- ")).slice(0, 3);
  return [
    `${card.name} — ${AREAS[card.area]}, ${STATUSES[card.status]}.`,
    card.summary,
    sections.get("Состояние") && sections.get("Состояние") !== "—" ? `Состояние: ${sections.get("Состояние")}` : "",
    sections.get("Следующие шаги") && sections.get("Следующие шаги") !== "—" ? `Дальше:\n${sections.get("Следующие шаги")}` : "",
    news.length ? `Последнее:\n${news.join("\n")}` : "",
    card.folders.length ? `Папки: ${card.folders.join(", ")}` : "",
    `Карточка: [[${archive.relPath(card).replace(/\.md$/, "")}]]`
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** The parts of a card worth putting into a chat's context (a few hundred tokens). */
export async function projectContext(archive: ProjectArchive, card: ProjectCard): Promise<string> {
  const current = await archive.read(card.slug);
  const sections = current?.sections ?? new Map<string, string>();
  const keep = ["Суть", "Состояние", "Следующие шаги", "Решения", "Заметки"]
    .map((heading) => [heading, sections.get(heading) ?? ""] as const)
    .filter(([, text]) => text && text !== "—")
    .map(([heading, text]) => `${heading}: ${text.slice(0, 900)}`);
  const news = (sections.get("Что нового") ?? "").split("\n").slice(0, 5).join("\n");
  return [
    `Проект «${card.name}» (${AREAS[card.area]}, ${STATUSES[card.status]}): ${card.summary}`,
    ...keep,
    news ? `Что нового:\n${news}` : "",
    card.folders.length ? `Папки: ${card.folders.join(", ")}` : ""
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 3_500);
}
