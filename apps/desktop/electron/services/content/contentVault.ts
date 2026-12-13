import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter, toFrontmatter, updateFrontmatter } from "@zaru/memory";
import { dayKey, slugify } from "../jarvis/jarvisVault.js";

/**
 * The content pipeline lives in the Vault under Content/:
 *   Channels/<slug>.md     voice, niche, audience and colours of each channel
 *   Inbox.md               reference links (Reels, TikToks, Shorts) waiting for analysis
 *   Inbox/                 video files dropped in directly (when a link cannot be downloaded)
 *   References/*.md        one analysis card per reference
 *   Plans/YYYY-Www.md      weekly content plans
 *   Review/<date> <slug>/  drafts ready for the user's approval (carousels, captions)
 * Nothing is ever published: the user reviews and posts.
 */
export interface ChannelProfile {
  slug: string;
  name: string;
  kind: "personal" | "faceless";
  platform: string;
  niche: string;
  audience: string;
  language: string;
  postsPerWeek: number;
  formats: string[];
  colors: { background: string; text: string; accent: string };
  /** Voice, style, do and don't (Markdown body). */
  voice: string;
}

export interface InboxItem {
  source: string;
  note: string;
  status: "pending" | "done" | "failed";
}

const VIDEO_URL =
  /https?:\/\/(?:www\.)?(?:instagram\.com\/(?:reel|reels|p)\/[\w-]+|tiktok\.com\/@[\w.-]+\/video\/\d+|vm\.tiktok\.com\/[\w-]+|youtube\.com\/shorts\/[\w-]+|youtube\.com\/watch\?v=[\w-]+|youtu\.be\/[\w-]+)[^\s)]*/i;

export function findVideoUrl(text: string): string | undefined {
  return text.match(VIDEO_URL)?.[0];
}

/** ISO week key like "2026-W48" (weeks start on Monday). */
export function weekKey(date: Date): string {
  const day = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((day.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

const INBOX_HEADER = `# Content Inbox

Ссылки на рилсы, тиктоки и шортсы для разбора. Пришлите ссылку Zaru в чат или добавьте
строку \`- [ ] ссылка — заметка\`. Видеофайлы можно класть в папку Inbox/ рядом.
Скажите «разбери рилсы» — Стратег проанализирует новые.

`;

const ITEM = /^- \[( |x|X|!)\] (\S+)(?:\s+—\s+(.*))?$/;

export class ContentVault {
  constructor(private readonly root: string) {}

  get contentRoot(): string {
    return path.join(this.root, "Content");
  }

  /** Vault-relative path (from the managed folder) for links in notes. */
  rel(...parts: string[]): string {
    return path.posix.join("Content", ...parts);
  }

  // ---- Channels -------------------------------------------------------------

  async channels(): Promise<ChannelProfile[]> {
    const dir = path.join(this.contentRoot, "Channels");
    let files: string[] = [];
    try {
      files = (await fs.readdir(dir)).filter((file) => file.endsWith(".md") && !file.startsWith("_"));
    } catch {
      return [];
    }
    const profiles: ChannelProfile[] = [];
    for (const file of files.sort()) {
      profiles.push(parseChannel(file.slice(0, -3), await fs.readFile(path.join(dir, file), "utf8")));
    }
    return profiles;
  }

  /** First-run setup: the personal blog profile and a template for faceless channels. */
  async ensureSetup(): Promise<void> {
    const dir = path.join(this.contentRoot, "Channels");
    await fs.mkdir(dir, { recursive: true });
    for (const folder of ["Inbox", "References", "Plans", "Review"]) {
      await fs.mkdir(path.join(this.contentRoot, folder), { recursive: true });
    }
    if ((await fs.readdir(dir)).length) return;
    await this.write(path.join(dir, "personal-blog.md"), renderChannel(PERSONAL_BLOG));
    await this.write(path.join(dir, "_faceless-template.md"), renderChannel(FACELESS_TEMPLATE));
  }

  // ---- Inbox ----------------------------------------------------------------

  async inbox(): Promise<InboxItem[]> {
    const markdown = await this.read(path.join(this.contentRoot, "Inbox.md"));
    const links = markdown
      .split("\n")
      .map((line) => line.match(ITEM))
      .filter((match): match is RegExpMatchArray => Boolean(match))
      .map((match) => ({
        source: match[2]!,
        note: (match[3] ?? "").replace(/\s*·\s*🔎.*$/, "").trim(),
        status: (match[1] === " " ? "pending" : match[1] === "!" ? "failed" : "done") as InboxItem["status"]
      }));
    // Video files dropped into Inbox/ count as pending until a reference card exists for them.
    let files: string[] = [];
    try {
      files = (await fs.readdir(path.join(this.contentRoot, "Inbox"))).filter((file) =>
        /\.(mp4|mov|m4v)$/i.test(file)
      );
    } catch {
      files = [];
    }
    const done = await this.analyzedSources();
    for (const file of files.sort()) {
      const source = this.rel("Inbox", file);
      links.push({ source, note: "", status: done.has(source) ? "done" : "pending" });
    }
    return links;
  }

  async addToInbox(source: string, note = ""): Promise<boolean> {
    const file = path.join(this.contentRoot, "Inbox.md");
    let markdown = await this.read(file);
    if (markdown.includes(source)) return false;
    if (!markdown.trim()) markdown = INBOX_HEADER;
    if (!markdown.endsWith("\n")) markdown += "\n";
    markdown += `- [ ] ${source}${note ? ` — ${note}` : ""}\n`;
    await this.write(file, markdown);
    return true;
  }

  async markInbox(source: string, status: "done" | "failed", note: string): Promise<void> {
    const file = path.join(this.contentRoot, "Inbox.md");
    const markdown = await this.read(file);
    if (!markdown) return;
    const lines = markdown.split("\n").map((line) => {
      const match = line.match(ITEM);
      if (!match || match[1] !== " " || match[2] !== source) return line;
      return `- [${status === "done" ? "x" : "!"}] ${source}${match[3] ? ` — ${match[3]}` : ""} · 🔎 ${note}`;
    });
    await this.write(file, lines.join("\n"));
  }

  /** Absolute path of a dropped video file (Content/Inbox/…), refusing anything outside it. */
  localVideo(source: string): string | undefined {
    if (!source.startsWith("Content/Inbox/")) return undefined;
    const target = path.resolve(this.root, source);
    return target.startsWith(path.join(this.contentRoot, "Inbox") + path.sep) ? target : undefined;
  }

  // ---- References, plans, review ---------------------------------------------

  async writeReference(title: string, source: string, markdown: string, date = new Date()): Promise<string> {
    const name = `${dayKey(date)} ${slugify(title, 50)}.md`;
    await this.write(
      path.join(this.contentRoot, "References", name),
      `${toFrontmatter({ type: "contentReference", source, analyzed_at: date.toISOString() })}${markdown}`
    );
    return this.rel("References", name);
  }

  async recentReferences(days = 21, now = new Date()): Promise<Array<{ path: string; markdown: string }>> {
    const dir = path.join(this.contentRoot, "References");
    const since = dayKey(new Date(now.getTime() - days * 86_400_000));
    let files: string[] = [];
    try {
      files = (await fs.readdir(dir)).filter((file) => file.endsWith(".md") && file.slice(0, 10) >= since);
    } catch {
      return [];
    }
    const result = [];
    for (const file of files.sort().slice(-20)) {
      result.push({ path: this.rel("References", file), markdown: await fs.readFile(path.join(dir, file), "utf8") });
    }
    return result;
  }

  async writePlan(week: string, markdown: string): Promise<string> {
    await this.write(path.join(this.contentRoot, "Plans", `${week}.md`), markdown);
    return this.rel("Plans", `${week}.md`);
  }

  async readPlan(week: string): Promise<string> {
    return this.read(path.join(this.contentRoot, "Plans", `${week}.md`));
  }

  /** A fresh folder in Review/ for one draft; returns its absolute and Vault-relative paths. */
  async reviewFolder(title: string, date = new Date()): Promise<{ abs: string; rel: string }> {
    const base = `${dayKey(date)} ${slugify(title, 40)}`;
    let name = base;
    for (let n = 2; await exists(path.join(this.contentRoot, "Review", name)); n += 1) name = `${base}-${n}`;
    const abs = path.join(this.contentRoot, "Review", name);
    await fs.mkdir(abs, { recursive: true });
    return { abs, rel: this.rel("Review", name) };
  }

  async reviewItems(limit = 12): Promise<string[]> {
    try {
      return (await fs.readdir(path.join(this.contentRoot, "Review")))
        .filter((name) => !name.startsWith("."))
        .sort()
        .reverse()
        .slice(0, limit)
        .map((name) => this.rel("Review", name));
    } catch {
      return [];
    }
  }

  /** Drafts in Review/ with their post.md status (review → approved / rejected), newest first. */
  async reviewDrafts(limit = 12): Promise<Array<{ path: string; title: string; status: string; format?: string; date?: string }>> {
    const drafts = [];
    for (const rel of await this.reviewItems(limit)) {
      const name = rel.split("/").pop() ?? rel;
      const markdown = await this.read(path.join(this.contentRoot, "Review", name, "post.md"));
      const { frontmatter, body } = parseFrontmatter(markdown);
      const heading = body.match(/^#\s+(.+)$/m)?.[1]?.trim();
      const date = name.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
      drafts.push({
        path: rel,
        title: heading ?? name.replace(/^\d{4}-\d{2}-\d{2}\s*/, ""),
        status: typeof frontmatter.status === "string" ? frontmatter.status : markdown ? "review" : "empty",
        ...(typeof frontmatter.format === "string" ? { format: frontmatter.format } : {}),
        ...(date ? { date } : {})
      });
    }
    return drafts;
  }

  /** Images of a draft (carousel slides, cover), in order: the preview sent with its approval. */
  async draftImages(rel: string, limit = 10): Promise<string[]> {
    const name = rel.split("/").pop() ?? "";
    if (!name || name.includes("..")) return [];
    const dir = path.join(this.contentRoot, "Review", name);
    try {
      return (await fs.readdir(dir))
        .filter((file) => /\.(png|jpe?g|webp)$/i.test(file) && !file.startsWith("."))
        .sort()
        .slice(0, limit)
        .map((file) => path.join(dir, file));
    } catch {
      return [];
    }
  }

  /** What a new version of a draft needs: its idea, style, channel and the previous text. */
  async draftSource(rel: string): Promise<{ title: string; idea: string; style?: string; channel?: string; previous: string }> {
    const name = rel.split("/").pop() ?? "";
    if (!name || name.includes("..")) throw new Error(`Not a draft: ${rel}`);
    const markdown = await this.read(path.join(this.contentRoot, "Review", name, "post.md"));
    if (!markdown) throw new Error(`No post.md in ${rel}`);
    const { frontmatter, body } = parseFrontmatter(markdown);
    const section = (heading: string) =>
      body.match(new RegExp(`^## ${heading}\\s*\\n([\\s\\S]*?)(?=^## |^> |(?![\\s\\S]))`, "m"))?.[1]?.trim() ?? "";
    const title = body.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? name;
    return {
      title,
      idea: section("Идея") || title,
      ...(typeof frontmatter.style === "string" ? { style: frontmatter.style.replace(/^zaru\//, "") } : {}),
      ...(typeof frontmatter.channel === "string" ? { channel: frontmatter.channel } : {}),
      previous: [section("Слайды"), section("Подпись")].filter(Boolean).join("\n\n")
    };
  }

  /** The user's decision on a draft, kept in its post.md (Zaru itself never publishes). */
  async setDraftStatus(rel: string, status: "approved" | "rejected" | "revised", now = new Date()): Promise<void> {
    const name = rel.split("/").pop() ?? "";
    if (!name || name.includes("..")) throw new Error(`Not a draft: ${rel}`);
    const file = path.join(this.contentRoot, "Review", name, "post.md");
    const markdown = await this.read(file);
    if (!markdown) throw new Error(`No post.md in ${rel}`);
    await this.write(file, updateFrontmatter(markdown, { status, decided: now.toISOString().slice(0, 10) }));
  }

  private async analyzedSources(): Promise<Set<string>> {
    const sources = new Set<string>();
    const dir = path.join(this.contentRoot, "References");
    let files: string[] = [];
    try {
      files = await fs.readdir(dir);
    } catch {
      return sources;
    }
    for (const file of files) {
      const { frontmatter } = parseFrontmatter(await this.read(path.join(dir, file)));
      if (typeof frontmatter.source === "string") sources.add(frontmatter.source);
    }
    return sources;
  }

  private async read(file: string): Promise<string> {
    return fs.readFile(file, "utf8").catch(() => "");
  }

  private async write(file: string, markdown: string): Promise<void> {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const temporary = `${file}.zaru-tmp`;
    await fs.writeFile(temporary, markdown, "utf8");
    await fs.rename(temporary, file);
  }
}

async function exists(target: string): Promise<boolean> {
  return fs.stat(target).then(() => true).catch(() => false);
}

export function parseChannel(slug: string, markdown: string): ChannelProfile {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const text = (key: string, fallback = "") =>
    typeof frontmatter[key] === "string" ? String(frontmatter[key]).trim() : fallback;
  const colors = (frontmatter.colors ?? {}) as Record<string, unknown>;
  const color = (key: string, fallback: string) =>
    typeof colors[key] === "string" && /^#[0-9a-f]{3,8}$/i.test(String(colors[key])) ? String(colors[key]) : fallback;
  return {
    slug,
    name: text("name", slug),
    kind: frontmatter.kind === "faceless" ? "faceless" : "personal",
    platform: text("platform", "Instagram"),
    niche: text("niche"),
    audience: text("audience"),
    language: text("language", "ru"),
    postsPerWeek: Math.max(1, Math.min(21, Number(frontmatter.posts_per_week) || 3)),
    formats: Array.isArray(frontmatter.formats)
      ? frontmatter.formats.filter((item): item is string => typeof item === "string")
      : ["reel", "carousel"],
    colors: {
      background: color("background", "#0b1220"),
      text: color("text", "#f1f5ff"),
      accent: color("accent", "#5ad1ff")
    },
    voice: body.replace(/^#\s+.*\n+/, "").trim()
  };
}

function renderChannel(profile: Omit<ChannelProfile, "slug">): string {
  return `${toFrontmatter({
    type: "contentChannel",
    name: profile.name,
    kind: profile.kind,
    platform: profile.platform,
    niche: profile.niche,
    audience: profile.audience,
    language: profile.language,
    posts_per_week: profile.postsPerWeek,
    formats: profile.formats,
    colors: profile.colors
  })}# ${profile.name}

${profile.voice}
`;
}

const PERSONAL_BLOG: Omit<ChannelProfile, "slug"> = {
  name: "Личный блог",
  kind: "personal",
  platform: "Instagram",
  niche: "студент-инженер: учёба, инженерия, бизнес и AI-инструменты",
  audience: "студенты технических вузов и начинающие предприниматели, 17–25 лет",
  language: "ru",
  postsPerWeek: 3,
  formats: ["reel", "carousel"],
  colors: { background: "#0b1220", text: "#f1f5ff", accent: "#5ad1ff" },
  voice: `## Голос

- От первого лица, как студент-инженер, который делится реальным опытом: что пробовал, что сработало, цифры.
- Просто и по делу, без пафоса и «успешного успеха». Лёгкая самоирония уместна.
- Каждый пост даёт одну конкретную пользу: инструмент, шаг, вывод.

## Делать

- Крючок в первые 1–2 секунды / первом слайде: результат, цифра или неожиданный факт.
- Знакомые форматы ниши вместо изобретения с нуля; без пустот, каждый кадр добавляет новое.
- Показывать процесс: экран, код, расчёты, рабочее место.

## Не делать

- Не выдумывать результаты и цифры.
- Не копировать чужие видео: референсы — только как формат.

> Отредактируйте этот профиль: ваш реальный голос, примеры удачных постов, цвета бренда.`
};

const FACELESS_TEMPLATE: Omit<ChannelProfile, "slug"> = {
  name: "Faceless-канал (шаблон)",
  kind: "faceless",
  platform: "Instagram",
  niche: "опишите нишу: например, юмор про студенческую жизнь",
  audience: "кто смотрит и зачем",
  language: "ru",
  postsPerWeek: 5,
  formats: ["reel", "carousel"],
  colors: { background: "#111111", text: "#ffffff", accent: "#ffcc00" },
  voice: `Скопируйте этот файл под новым именем (без _ в начале) и заполните: тон, рубрики,
примеры удачных постов, что запрещено. Файлы с _ в начале Zaru пропускает.`
};
