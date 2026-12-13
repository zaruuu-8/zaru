import fs from "node:fs/promises";
import path from "node:path";
import { toFrontmatter } from "@zaru/memory";
import { createId } from "@zaru/shared";
import type { EngineHub } from "../engines/hub.js";
import { slugify } from "../jarvis/jarvisVault.js";
import type { ChannelProfile, ContentVault, InboxItem } from "./contentVault.js";
import { weekKey } from "./contentVault.js";
import type { MediaTools } from "./mediaTools.js";
import { renderCarouselHtml, type CarouselSpec } from "./carousel.js";

/** Skills from the library loaded for each content job (Instagram playbook, retention psychology, humanizer). */
export const CONTENT_SKILLS = {
  analysis: ["content-principles/content-principles", "instagram-agent-skill/ig-reel"],
  plan: [
    "instagram-agent-skill/ig-plan",
    "instagram-agent-skill/ig-reel",
    "instagram-agent-skill/ig-caption",
    "instagram-agent-skill/ig-human",
    "content-principles/content-principles",
    // The user's own style skills (learnt from references), e.g. zaru/movie-question-short.
    "zaru/*"
  ],
  carousel: [
    "instagram-agent-skill/ig-carousel",
    "instagram-agent-skill/ig-caption",
    "instagram-agent-skill/ig-human"
  ]
};

export interface ContentDeps {
  vault: ContentVault;
  hub: EngineHub;
  media: MediaTools;
  /** Local Whisper on a 16 kHz WAV file; "" when there is no speech. */
  transcribe: (wavFile: string) => Promise<string>;
  /** <userData>/content: downloads, frames, scratch (outside the Vault). */
  workRoot: string;
  /** HTML pages (1080×1350) → PNG buffers; provided by Electron main. */
  renderPng?: (html: string[]) => Promise<Buffer[]>;
  now?: () => Date;
}

function channelBrief(channels: ChannelProfile[]): string {
  return channels
    .map(
      (channel) =>
        `### ${channel.name} (${channel.slug}, ${channel.kind}, ${channel.platform}, ${channel.postsPerWeek}/week, formats: ${channel.formats.join(", ")})\nNiche: ${channel.niche}\nAudience: ${channel.audience}\nLanguage: ${channel.language}\n${channel.voice.slice(0, 1500)}`
    )
    .join("\n\n");
}

// ---- Strategist: reference analysis ------------------------------------------------

const ANALYSIS_PROMPT = `You are the Strategist in the user's content team. Analyse one short-form reference video
for its FORMAT (never to re-upload it). Look at sheet.jpg in the current folder (a contact sheet of frames,
labelled with timestamps) and open individual frame_*.jpg files if you need detail.

Write the card in Russian, in Markdown, exactly with these sections:
# <short title of the format, 3–6 words>
**Ниша:** … · **Формат:** … · **Длина:** … с
## Крючок (0–3 с)
## Структура по секундам
## Монтаж и визуал
## Текст и подпись
## Почему это работает
## Как адаптировать
(one concrete idea per channel below, in that channel's voice, with a hook line)
## Теги
(5–10 lowercase tags: niche, format, hook type)`;

export interface AnalysisResult {
  source: string;
  ok: boolean;
  reference?: string;
  title?: string;
  error?: string;
}

export async function analyzeReference(item: InboxItem, deps: ContentDeps): Promise<AnalysisResult> {
  const work = path.join(deps.workRoot, "refs", createId("ref"));
  await fs.mkdir(work, { recursive: true });
  try {
    let video = deps.vault.localVideo(item.source);
    let caption = item.note;
    if (!video) {
      const download = await deps.media.download(item.source, work);
      video = download.video;
      caption = [item.note, download.caption].filter(Boolean).join("\n");
    }
    const [{ duration }, { frames, sheet }] = await Promise.all([
      deps.media.info(video),
      deps.media.frames(video, work)
    ]);
    let transcript = "";
    try {
      transcript = await deps.transcribe(await deps.media.audio(video, path.join(work, "audio.wav")));
    } catch {
      transcript = "";
    }
    const channels = await deps.vault.channels();
    const result = await deps.hub.run(
      { kind: "research", complexity: 2, reason: "reference analysis" },
      {
        prompt: `${ANALYSIS_PROMPT}\n\nSource: ${item.source}\nDuration: ${Math.round(duration)} s\nFrames: ${frames
          .map((frame) => path.basename(frame))
          .join(", ")}\n\nCaption / note:\n${caption || "—"}\n\nTranscript (speech):\n${transcript || "— no speech —"}\n\nChannels:\n${channelBrief(channels)}`,
        cwd: work,
        access: "read",
        timeoutMs: 6 * 60_000,
        maxTurns: 14,
        skills: CONTENT_SKILLS.analysis
      },
      "claude:sonnet"
    );
    if (!result.ok) throw new Error(result.error ?? "analysis failed");
    const title = result.text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "Референс";
    const sheetName = `${slugify(title, 40)}-sheet.jpg`;
    const reference = await deps.vault.writeReference(
      title,
      item.source,
      `${result.text.trim()}\n\n## Исходник\n\n- ${item.source}\n- Кадры: ![[${sheetName}]]\n${transcript ? `\n<details><summary>Расшифровка</summary>\n\n${transcript}\n\n</details>\n` : ""}`,
      deps.now?.() ?? new Date()
    );
    // Keep the contact sheet next to the card so it shows inside Obsidian.
    await fs.copyFile(sheet, path.join(path.dirname(path.join(deps.vault.contentRoot, "..", reference)), sheetName));
    await deps.vault.markInbox(item.source, "done", `[[${reference.replace(/\.md$/, "")}|разбор]]`);
    return { source: item.source, ok: true, reference, title };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await deps.vault.markInbox(item.source, "failed", message.slice(0, 160));
    return { source: item.source, ok: false, error: message };
  } finally {
    // Downloads and frames are scratch; only the card and the sheet stay (in the Vault).
    await fs.rm(work, { recursive: true, force: true });
  }
}

export async function analyzeInbox(deps: ContentDeps, limit = 5): Promise<AnalysisResult[]> {
  const pending = (await deps.vault.inbox()).filter((item) => item.status === "pending").slice(0, limit);
  const results: AnalysisResult[] = [];
  for (const item of pending) results.push(await analyzeReference(item, deps));
  return results;
}

// ---- Strategist: weekly plan --------------------------------------------------------

export interface PlanItem {
  id: string;
  channel: string;
  day: string;
  format: string;
  title: string;
  hook: string;
  outline: string[];
  caption: string;
  hashtags: string[];
  assets: string[];
  reference?: string;
}

const PLAN_PROMPT = `You are the Strategist. Build next week's content plan for the user's channels.
Use the channel profiles (voice, niche, audience, cadence, formats) and the analysed references
(familiar formats that already work — adapt them, never copy). Each post gives one concrete value.

Reply in Russian with:
1) A Markdown plan: "# Контент-план <week>", then per channel "## <channel name>" with one "### <day> — <format>: <title>"
   block per post: hook (first 1–2 s / first slide), outline (beats or slides), ready caption in the channel's voice
   with a call to action, hashtags, assets needed (own footage, screen recording, stock, carousel), reference link if used.
2) After the plan, a fenced block \`\`\`json with an array of posts:
   [{"id":"p1","channel":"<channel slug>","day":"Пн","format":"reel|carousel|story","title":"…","hook":"…",
     "outline":["…"],"caption":"…","hashtags":["…"],"assets":["…"],"reference":"<reference path or empty>"}]
Respect each channel's posts_per_week. Do not invent facts or results about the user.`;

export function parsePlanItems(text: string): PlanItem[] {
  const block = text.match(/```json\s*([\s\S]*?)```/)?.[1];
  if (!block) return [];
  try {
    const value = JSON.parse(block) as unknown;
    if (!Array.isArray(value)) return [];
    const list = (input: unknown) =>
      Array.isArray(input) ? input.filter((item): item is string => typeof item === "string") : [];
    const str = (input: unknown) => (typeof input === "string" ? input.trim() : "");
    return value
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
      .map((item, index) => ({
        id: str(item.id) || `p${index + 1}`,
        channel: str(item.channel),
        day: str(item.day),
        format: str(item.format) || "reel",
        title: str(item.title),
        hook: str(item.hook),
        outline: list(item.outline),
        caption: str(item.caption),
        hashtags: list(item.hashtags),
        assets: list(item.assets),
        ...(str(item.reference) ? { reference: str(item.reference) } : {})
      }))
      .filter((item) => item.title);
  } catch {
    return [];
  }
}

export async function weeklyPlan(
  deps: ContentDeps
): Promise<{ plan: string; week: string; items: PlanItem[]; model: string }> {
  const now = deps.now?.() ?? new Date();
  const next = new Date(now.getTime() + 7 * 86_400_000);
  // Plan the coming week; on Monday–Wednesday plan the current one.
  const week = weekKey(now.getDay() >= 1 && now.getDay() <= 3 ? now : next);
  const channels = await deps.vault.channels();
  if (!channels.length) throw new Error("No channel profiles in Content/Channels yet.");
  const references = await deps.vault.recentReferences(21, now);
  const previous = await deps.vault.readPlan(weekKey(new Date(now.getTime() - 7 * 86_400_000)));
  const result = await deps.hub.run(
    { kind: "reasoning", complexity: 2, reason: "weekly content plan" },
    {
      prompt: `${PLAN_PROMPT}\n\nWeek: ${week}\n\n## Channels\n\n${channelBrief(channels)}\n\n## References (last 3 weeks)\n\n${
        references.map((ref) => `[${ref.path}]\n${ref.markdown.slice(0, 2500)}`).join("\n\n---\n\n") ||
        "— none yet —"
      }\n\n## Last week's plan (avoid repeating)\n\n${previous.slice(0, 4000) || "—"}`,
      cwd: path.join(deps.workRoot, "plans"),
      access: "read",
      timeoutMs: 10 * 60_000,
      maxTurns: 14,
      skills: CONTENT_SKILLS.plan
    }
  );
  if (!result.ok) throw new Error(result.error ?? "plan failed");
  const items = parsePlanItems(result.text);
  const markdown = `${toFrontmatter({
    type: "contentPlan",
    week,
    created_at: now.toISOString(),
    model: result.model.label,
    posts: items.length
  })}${result.text.replace(/```json[\s\S]*?```/, "").trim()}\n\n\`\`\`json\n${JSON.stringify(items, null, 2)}\n\`\`\`\n`;
  const plan = await deps.vault.writePlan(week, markdown);
  return { plan, week, items, model: result.model.label };
}

// ---- Creator: carousels ---------------------------------------------------------------

const CAROUSEL_PROMPT = `You are the Creator. Turn the idea into an Instagram carousel (6–8 slides) for the channel.
Slide 1 is the hook (a bold promise, number or surprising fact, max 8 words). Then one idea per slide, short
and concrete (heading max 7 words, body max 30 words). The last slide is a call to action in the channel's voice.
Reply with ONLY JSON:
{"title":"…","slides":[{"kind":"cover|content|cta","heading":"…","body":"…"}],"caption":"…","hashtags":["…"]}`;

export function parseCarousel(text: string): CarouselSpec {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) throw new Error("The Creator did not return JSON.");
  const value = JSON.parse(json) as Record<string, unknown>;
  const slides = (Array.isArray(value.slides) ? value.slides : [])
    .filter((slide): slide is Record<string, unknown> => Boolean(slide) && typeof slide === "object")
    .map((slide) => ({
      kind: (slide.kind === "cover" || slide.kind === "cta" ? slide.kind : "content") as "cover" | "content" | "cta",
      heading: typeof slide.heading === "string" ? slide.heading.trim() : "",
      body: typeof slide.body === "string" ? slide.body.trim() : ""
    }))
    .filter((slide) => slide.heading || slide.body)
    .slice(0, 10);
  if (slides.length < 2) throw new Error("The carousel needs at least two slides.");
  return {
    title: typeof value.title === "string" ? value.title.trim() : slides[0]!.heading,
    slides,
    caption: typeof value.caption === "string" ? value.caption.trim() : "",
    hashtags: Array.isArray(value.hashtags)
      ? value.hashtags.filter((tag): tag is string => typeof tag === "string").slice(0, 15)
      : []
  };
}

export async function createCarousel(
  idea: string,
  deps: ContentDeps,
  channelSlug?: string
): Promise<{ folder: string; slides: number; model: string; title: string }> {
  const channels = await deps.vault.channels();
  const channel = channels.find((item) => item.slug === channelSlug) ?? channels[0];
  if (!channel) throw new Error("No channel profiles in Content/Channels yet.");
  const result = await deps.hub.run(
    { kind: "design", complexity: 2, reason: "carousel" },
    {
      prompt: `${CAROUSEL_PROMPT}\n\nChannel:\n${channelBrief([channel])}\n\nIdea:\n${idea}`,
      cwd: path.join(deps.workRoot, "carousels"),
      access: "read",
      timeoutMs: 6 * 60_000,
      maxTurns: 12,
      skills: CONTENT_SKILLS.carousel
    }
  );
  if (!result.ok) throw new Error(result.error ?? "carousel design failed");
  const spec = parseCarousel(result.text);
  const folder = await deps.vault.reviewFolder(spec.title, deps.now?.() ?? new Date());
  const pages = renderCarouselHtml(spec, channel);
  if (deps.renderPng) {
    const images = await deps.renderPng(pages);
    await Promise.all(
      images.map((png, index) =>
        fs.writeFile(path.join(folder.abs, `slide-${String(index + 1).padStart(2, "0")}.png`), png)
      )
    );
  } else {
    await Promise.all(
      pages.map((html, index) =>
        fs.writeFile(path.join(folder.abs, `slide-${String(index + 1).padStart(2, "0")}.html`), html)
      )
    );
  }
  const slideList = spec.slides
    .map((slide, index) => `${index + 1}. **${slide.heading}** ${slide.body}`)
    .join("\n");
  await fs.writeFile(
    path.join(folder.abs, "post.md"),
    `${toFrontmatter({
      type: "contentDraft",
      format: "carousel",
      channel: channel.slug,
      status: "review",
      model: result.model.label
    })}# ${spec.title}

${spec.slides.map((_, index) => `![[slide-${String(index + 1).padStart(2, "0")}.png]]`).join("\n")}

## Подпись

${spec.caption}

${spec.hashtags.map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" ")}

## Слайды

${slideList}

## Идея

${idea}

> Черновик. Проверьте, поправьте и публикуйте сами — Zaru ничего не публикует.
`,
    "utf8"
  );
  return { folder: folder.rel, slides: spec.slides.length, model: result.model.label, title: spec.title };
}
