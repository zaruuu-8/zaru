import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter, safeMemoryFilename, toFrontmatter, updateFrontmatter } from "@zaru/memory";

/**
 * The project archive in the Vault, laid out like a real Second Brain:
 *
 *   Zaru AI/Projects/_Карта проектов.md   one line per project, grouped by area (read this first)
 *   Zaru AI/Projects/<Name>.md            the project card (active, paused, ideas)
 *   Zaru AI/Projects/Archive/<Name>.md    finished or dropped projects
 *
 * A card's frontmatter is the cheap part (name, area, status, one-line summary, aliases, folders);
 * the body holds the details in fixed sections. Zaru reads the map, then only the card it needs.
 */
export const AREAS = {
  work: "Работа",
  study: "Учёба",
  startup: "Стартап",
  side: "Сайд-хасл",
  personal: "Личное",
  other: "Другое"
} as const;
export type Area = keyof typeof AREAS;

export const STATUSES = {
  active: "в работе",
  paused: "на паузе",
  idea: "идея",
  done: "завершён",
  dropped: "закрыт"
} as const;
export type ProjectStatus = keyof typeof STATUSES;

/** Card sections, in order. "Что нового" is a dated log, newest first. */
export const SECTIONS = ["Суть", "Состояние", "Следующие шаги", "Решения", "Заметки", "Что нового", "Связи"] as const;
export type Section = (typeof SECTIONS)[number];

export interface ProjectCard {
  /** File name without .md: also the [[link]] target. */
  slug: string;
  name: string;
  area: Area;
  status: ProjectStatus;
  /** One line: what it is and where it stands. */
  summary: string;
  /** Other names the user uses for it ("бот", "зару"). */
  aliases: string[];
  /** Folders on this Mac that belong to the project. */
  folders: string[];
  /** Chats, repos, docs elsewhere (ChatGPT / Claude projects, GitHub, Notion…). */
  links: string[];
  tags: string[];
  /** YYYY-MM-DD of the last change to the card. */
  updated: string;
  /** Last seen state of the folders (git HEAD + newest file), to skip unchanged ones at night. */
  fingerprint?: string;
  archived: boolean;
}

export const MAP_FILE = "_Карта проектов.md";
const LOG_LIMIT = 40;

function today(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && Boolean(item.trim())) : [];
}

export function isArea(value: unknown): value is Area {
  return typeof value === "string" && value in AREAS;
}

export function isStatus(value: unknown): value is ProjectStatus {
  return typeof value === "string" && value in STATUSES;
}

/** Splits a card body into its sections (unknown headings are kept under their own name). */
export function cardSections(body: string): Map<string, string> {
  const sections = new Map<string, string>();
  const parts = body.split(/^## /m).slice(1);
  for (const part of parts) {
    const newline = part.indexOf("\n");
    const heading = (newline === -1 ? part : part.slice(0, newline)).trim();
    sections.set(heading, newline === -1 ? "" : part.slice(newline + 1).trim());
  }
  return sections;
}

function renderBody(card: ProjectCard, sections: Map<string, string>): string {
  const meta = [
    `**Сфера:** ${AREAS[card.area]}`,
    `**Статус:** ${STATUSES[card.status]}`,
    card.folders.length ? `**Папки:** ${card.folders.map((folder) => `\`${folder}\``).join(", ")}` : "",
    card.links.length ? `**Ссылки:** ${card.links.join(", ")}` : ""
  ]
    .filter(Boolean)
    .join(" · ");
  const known = SECTIONS.map((heading) => `## ${heading}\n\n${sections.get(heading)?.trim() || "—"}\n`);
  const extra = [...sections.entries()]
    .filter(([heading]) => !(SECTIONS as readonly string[]).includes(heading))
    .map(([heading, text]) => `## ${heading}\n\n${text.trim()}\n`);
  return `# ${card.name}\n\n> ${card.summary || "—"}\n\n${meta}\n\n${[...known, ...extra].join("\n")}`;
}

function frontmatterOf(card: ProjectCard): Record<string, unknown> {
  return {
    type: "project",
    name: card.name,
    area: card.area,
    status: card.status,
    summary: card.summary,
    aliases: card.aliases,
    folders: card.folders,
    links: card.links,
    tags: card.tags,
    updated: card.updated,
    ...(card.fingerprint ? { fingerprint: card.fingerprint } : {})
  };
}

export class ProjectArchive {
  readonly root: string;

  /** `managedRoot`: the Zaru folder inside the Vault ("…/Second Brain/Zaru AI"). */
  constructor(private readonly managedRoot: string) {
    this.root = path.join(managedRoot, "Projects");
  }

  private file(card: Pick<ProjectCard, "slug" | "archived">): string {
    return path.join(this.root, ...(card.archived ? ["Archive"] : []), `${card.slug}.md`);
  }

  /** Vault-relative path of a card, for links and messages. */
  relPath(card: Pick<ProjectCard, "slug" | "archived">): string {
    return path.relative(path.dirname(this.managedRoot), this.file(card)).split(path.sep).join("/");
  }

  async list(): Promise<ProjectCard[]> {
    const cards: ProjectCard[] = [];
    for (const [dir, archived] of [[this.root, false], [path.join(this.root, "Archive"), true]] as const) {
      const names = await fs.readdir(dir).catch(() => [] as string[]);
      for (const name of names) {
        if (!name.endsWith(".md") || name.startsWith("_") || name.startsWith(".")) continue;
        const card = await this.readCard(path.join(dir, name), archived);
        if (card) cards.push(card);
      }
    }
    return cards.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }

  private async readCard(file: string, archived: boolean): Promise<ProjectCard | undefined> {
    const markdown = await fs.readFile(file, "utf8").catch(() => "");
    const { frontmatter } = parseFrontmatter(markdown);
    if (frontmatter.type !== "project") return undefined;
    const slug = path.basename(file, ".md");
    return {
      slug,
      name: typeof frontmatter.name === "string" ? frontmatter.name : slug,
      area: isArea(frontmatter.area) ? frontmatter.area : "other",
      status: isStatus(frontmatter.status) ? frontmatter.status : "active",
      summary: typeof frontmatter.summary === "string" ? frontmatter.summary : "",
      aliases: strings(frontmatter.aliases),
      folders: strings(frontmatter.folders),
      links: strings(frontmatter.links),
      tags: strings(frontmatter.tags),
      updated: typeof frontmatter.updated === "string" ? frontmatter.updated : String(frontmatter.updated ?? ""),
      ...(typeof frontmatter.fingerprint === "string" ? { fingerprint: frontmatter.fingerprint } : {}),
      archived
    };
  }

  /** The card and its sections. */
  async read(slug: string): Promise<{ card: ProjectCard; sections: Map<string, string> } | undefined> {
    const card = (await this.list()).find((item) => item.slug === slug);
    if (!card) return undefined;
    const { body } = parseFrontmatter(await fs.readFile(this.file(card), "utf8"));
    return { card, sections: cardSections(body) };
  }

  /** A project by its name, slug or alias (case and "ё" ignored). */
  async find(name: string): Promise<ProjectCard | undefined> {
    const wanted = normalise(name);
    if (!wanted) return undefined;
    const cards = await this.list();
    return (
      cards.find((card) => [card.name, card.slug, ...card.aliases].some((item) => normalise(item) === wanted)) ??
      cards.find((card) => [card.name, ...card.aliases].some((item) => normalise(item).startsWith(wanted) && wanted.length >= 3))
    );
  }

  /** Projects named in a message ("что по стартапу Zaru?", "аренда для кофейни"), word forms included. */
  async mentioned(text: string): Promise<ProjectCard[]> {
    const haystack = ` ${normalise(text)} `;
    return (await this.list()).filter((card) =>
      [card.name, ...card.aliases].some((name) => {
        const pattern = namePattern(name);
        return pattern ? pattern.test(haystack) : false;
      })
    );
  }

  /** A project whose folders include `folder` (or a parent of it). */
  async byFolder(folder: string): Promise<ProjectCard | undefined> {
    const target = path.resolve(folder);
    return (await this.list()).find((card) =>
      card.folders.some((item) => target === path.resolve(item) || target.startsWith(`${path.resolve(item)}${path.sep}`))
    );
  }

  /**
   * Creates or replaces a card. Sections not given keep their current text;
   * a new name gets a new file (the old one is removed), keeping links stable otherwise.
   */
  async save(
    input: Omit<ProjectCard, "slug" | "updated" | "archived"> & { slug?: string },
    sections: Partial<Record<Section, string>> = {},
    now = new Date()
  ): Promise<ProjectCard> {
    const existing = input.slug ? await this.read(input.slug) : undefined;
    const slug = existing?.card.slug ?? (await this.freeSlug(input.name));
    const card: ProjectCard = {
      ...input,
      slug,
      updated: today(now),
      archived: input.status === "done" || input.status === "dropped"
    };
    const merged = new Map(existing?.sections ?? []);
    for (const [heading, text] of Object.entries(sections)) if (text !== undefined) merged.set(heading, text);
    if (existing && existing.card.archived !== card.archived) await fs.rm(this.file(existing.card), { force: true });
    await this.writeFile(card, merged);
    await this.writeMap();
    return card;
  }

  /** Adds a dated line to a section ("Что нового", "Заметки", "Решения"), newest first. */
  async addLine(slug: string, heading: Section, line: string, now = new Date()): Promise<ProjectCard | undefined> {
    const current = await this.read(slug);
    if (!current) return undefined;
    const previous = (current.sections.get(heading) ?? "").split("\n").filter((item) => item.trim() && item.trim() !== "—");
    const entry = `- ${today(now)}: ${line.trim().replace(/\n+/g, " ")}`;
    if (previous.includes(entry)) return current.card;
    current.sections.set(heading, [entry, ...previous].slice(0, LOG_LIMIT).join("\n"));
    const card = { ...current.card, updated: today(now) };
    await this.writeFile(card, current.sections);
    await this.writeMap();
    return card;
  }

  /** Removes dated lines containing `text` from Заметки / Решения (an auto-memory the user rejected). */
  async removeLine(slug: string, text: string): Promise<boolean> {
    const current = await this.read(slug);
    if (!current) return false;
    let removed = false;
    for (const heading of ["Заметки", "Решения"] as const) {
      const lines = (current.sections.get(heading) ?? "").split("\n");
      const kept = lines.filter((line) => !(line.startsWith("- ") && line.includes(text)));
      if (kept.length !== lines.length) {
        removed = true;
        current.sections.set(heading, kept.join("\n").trim() || "—");
      }
    }
    if (removed) await this.writeFile(current.card, current.sections);
    return removed;
  }

  /** Moves a card between active and archive with its new status. */
  async setStatus(slug: string, status: ProjectStatus, now = new Date()): Promise<ProjectCard | undefined> {
    const current = await this.read(slug);
    if (!current) return undefined;
    const card = { ...current.card, status, updated: today(now), archived: status === "done" || status === "dropped" };
    if (card.archived !== current.card.archived) await fs.rm(this.file(current.card), { force: true });
    await this.writeFile(card, current.sections);
    await this.writeMap();
    return card;
  }

  /** Just the frontmatter fields (fingerprint after a nightly check, aliases, links). */
  async patch(slug: string, fields: Partial<Pick<ProjectCard, "fingerprint" | "aliases" | "links" | "folders" | "tags">>): Promise<void> {
    const current = (await this.list()).find((item) => item.slug === slug);
    if (!current) return;
    const file = this.file(current);
    const markdown = await fs.readFile(file, "utf8");
    await fs.writeFile(file, updateFrontmatter(markdown, fields), "utf8");
    if (fields.aliases || fields.folders) await this.writeMap();
  }

  /**
   * The map: every project in one short line, grouped by area. This is what Zaru reads to know
   * "everything I am working on" for a few hundred tokens.
   */
  async writeMap(): Promise<string> {
    const cards = await this.list();
    const line = (card: ProjectCard) =>
      `- [[${card.slug}|${card.name}]] — ${card.summary || "без описания"} · ${STATUSES[card.status]} · ${card.updated}`;
    const groups = (Object.keys(AREAS) as Area[])
      .map((area) => {
        const items = cards.filter((card) => card.area === area && !card.archived);
        return items.length ? `## ${AREAS[area]}\n\n${items.map(line).join("\n")}\n` : "";
      })
      .filter(Boolean);
    const archived = cards.filter((card) => card.archived);
    const markdown = `${toFrontmatter({ type: "projectMap", updated: today(), projects: cards.length })}# Карта проектов

Все проекты по сферам. Карточка проекта — по ссылке; завершённые — в Archive.
Добавить: «подключи папку ~/… как проект …» или «добавь проект …».

${groups.join("\n") || "Пока пусто.\n"}${archived.length ? `\n## Архив\n\n${archived.map(line).join("\n")}\n` : ""}`;
    await fs.mkdir(this.root, { recursive: true });
    await fs.writeFile(path.join(this.root, MAP_FILE), markdown, "utf8");
    return markdown;
  }

  /** The map as plain text for a model or a chat reply (no frontmatter). */
  async mapText(): Promise<string> {
    const markdown = await fs.readFile(path.join(this.root, MAP_FILE), "utf8").catch(() => "");
    return (markdown ? parseFrontmatter(markdown).body : (await this.writeMap())).trim();
  }

  private async writeFile(card: ProjectCard, sections: Map<string, string>): Promise<void> {
    const file = this.file(card);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, `${toFrontmatter(frontmatterOf(card))}${renderBody(card, sections)}`, "utf8");
  }

  private async freeSlug(name: string): Promise<string> {
    const base = safeMemoryFilename(name.replace(/[[\]#^|]/g, "")).replace(/\.md$/, "");
    const taken = new Set((await this.list()).map((card) => card.slug.toLowerCase()));
    let slug = base;
    for (let n = 2; taken.has(slug.toLowerCase()) || slug.toLowerCase() === MAP_FILE.replace(/\.md$/, "").toLowerCase(); n += 1) {
      slug = `${base} ${n}`;
    }
    return slug;
  }
}

export function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * A name as a pattern that also matches its Russian word forms: long words lose their ending
 * ("кофейня" → "кофейн…"), short ones must match whole ("кофе" ≠ "кофемашина").
 */
export function namePattern(name: string): RegExp | undefined {
  const words = normalise(name).split(" ").filter(Boolean);
  if (!words.length || words.join("").length < 3) return undefined;
  const parts = words.map((word) => {
    const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (word.length < 5 || !/[а-я]/.test(word)) return escaped(word);
    const stem = word.replace(/(ая|яя|ое|ее|ый|ий|ой|ые|ие|ов|ев|ам|ям|ах|ях|а|я|о|е|ы|и|у|ю|ь|й)$/u, "");
    return `${escaped(stem.length >= 4 ? stem : word)}\\p{L}{0,3}`;
  });
  return new RegExp(`(?:^|\\s)${parts.join("\\s+")}(?=\\s|$)`, "u");
}
