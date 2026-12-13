import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { toFrontmatter } from "@zaru/memory";
import type { ChannelProfile, ContentVault } from "./contentVault.js";
import type { ContentDeps } from "./contentPipeline.js";
import { downloadPhoto, searchPhotos, type OpenPhoto } from "./openverse.js";

/**
 * A carousel built from one of the user's style skills (zaru/<style>): the copy, the
 * photo choice and the HTML/CSS follow the style's SKILL.md instead of a fixed template.
 * Photos come from Openverse (adaptable open licences) and are credited in the draft.
 */
export interface StyledSlidePlan {
  role: string;
  /** Text content the HTML step lays out (headline, paragraphs, subtitle…). */
  copy: Record<string, string | string[]>;
  /** Openverse queries for this slide's photos (several for collage covers). */
  photoQueries: string[];
}

export interface StyledPlan {
  title: string;
  slides: StyledSlidePlan[];
  caption: string;
  hashtags: string[];
}

const PLAN_PROMPT = `You are the Creator. Make a NEW Instagram carousel on the user's idea in the style skill named below.
Load and follow that skill exactly (slide blueprint, copy rules, tone, word limits). Write in the channel's language.
Photos will be real, openly licensed photos found by search (not the author's own), so: do not invent personal facts,
numbers or credentials about the author; phrase advice honestly ("я бы сказал себе в 17…" is fine, fake stats are not).
For every slide give photo search queries in ENGLISH for an aesthetic, candid, Pinterest-like look (not corporate stock):
e.g. "student reading cafe window", "train window europe travel", "messy desk notebook coffee", "girl backpack prague street".
A 2×2 cover needs 4 queries; other slides need 1–2. Reply with ONLY JSON:
{"title":"…","slides":[{"role":"cover|tip|cta","copy":{"headline":"…","subtitle":"…","paragraphs":["…"]},"photoQueries":["…"]}],
 "caption":"…","hashtags":["…"]}`;

const PICK_PROMPT = `Pick photos for each slide of an Instagram carousel. For each slide, the candidate photos are shown in a
contact sheet (candidates-<slide>.jpg in this folder; each tile is labelled with its id file name). Choose the most aesthetic,
candid, Pinterest-like photos that fit the slide's meaning: natural light, real places, no watermarks, no visible text,
no logos, calm darker area at the top-left for text. Avoid near-duplicates across slides. Be strict: dull, blurry,
corporate or off-topic photos are worse than none. When a slide has no good candidate (or no sheet), give an image prompt
instead and it will be generated in the same candid Pinterest look.
Reply with ONLY JSON, one entry per slide:
{"1": {"ids": ["<id>", …]} , "2": {"generate": ["<English prompt for a candid, natural-light, phone-photo style image>"]}, …}
with exactly the number of photos each slide asks for (ids and generate prompts together).`;

const HTML_PROMPT = `Lay out each slide as a self-contained HTML document (1080×1350, no scripts, no external URLs)
following the style skill's design system and slide templates exactly. Photos are in this folder (photo-<slide>-<n>.jpg);
look at them before placing text, set background-position so faces/subjects avoid the text, and use the style's
shadow/scrim rules for contrast. Reference a photo ONLY as {{photo:<slide>-<n>}} (it will be replaced by the image).
Fonts: use the stack from the skill and end it with -apple-system, "SF Pro Display", "Helvetica Neue", sans-serif
(system fonts with Cyrillic). Reply with ONLY JSON: {"slides":["<!doctype html>…", …]} in slide order.`;

function parseJson<T>(text: string, what: string): T {
  const match = text.match(/\{[\s\S]*\}/)?.[0];
  if (!match) throw new Error(`The Creator returned no JSON for ${what}.`);
  return JSON.parse(match) as T;
}

function slugifyIdea(idea: string): string {
  return idea.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40).replace(/^-|-$/g, "") || "carousel";
}

function photoCount(slide: StyledSlidePlan): number {
  return slide.role === "cover" ? Math.min(4, Math.max(1, slide.photoQueries.length)) : 1;
}

function sips(args: string[]): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile("/usr/bin/sips", args, { timeout: 60_000 }, (error) => (error ? reject(error) : resolve()))
  );
}

export interface StyledCarouselResult {
  folder: string;
  slides: number;
  title: string;
  photos: OpenPhoto[];
  generated: number;
  models: string[];
}

export async function createStyledCarousel(
  idea: string,
  style: string,
  deps: ContentDeps & { sheet: (out: string, columns: number, width: number, files: string[]) => Promise<string> },
  channelSlug?: string
): Promise<StyledCarouselResult> {
  const vault: ContentVault = deps.vault;
  const channels = await vault.channels();
  const channel: ChannelProfile | undefined = channels.find((item) => item.slug === channelSlug) ?? channels[0];
  if (!channel) throw new Error("No channel profiles in Content/Channels yet.");
  const skill = style.startsWith("zaru/") ? style : `zaru/${style}`;
  const work = path.join(deps.workRoot, "styled", slugifyIdea(idea));
  await fs.mkdir(work, { recursive: true });
  const models: string[] = [];

  // 1. Copy and photo queries, written by the style skill (kept on disk so a retry costs nothing).
  const planFile = path.join(work, "plan.json");
  let plan: StyledPlan | undefined = await fs
    .readFile(planFile, "utf8")
    .then((text) => JSON.parse(text) as StyledPlan)
    .catch(() => undefined);
  if (!plan) {
  const planned = await deps.hub.run(
    { kind: "design", complexity: 3, reason: "styled carousel copy" },
    {
      prompt: `${PLAN_PROMPT}\n\nStyle skill: ${skill.split("/")[1]}\nChannel: ${channel.name} (${channel.language}); niche: ${channel.niche}; audience: ${channel.audience}\nVoice:\n${channel.voice.slice(0, 1500)}\n\nIdea:\n${idea}`,
      cwd: work,
      access: "read",
      timeoutMs: 8 * 60_000,
      maxTurns: 12,
      skills: [skill, "instagram-agent-skill/ig-caption", "instagram-agent-skill/ig-human", "humanizer/humanizer"]
    }
  );
  if (!planned.ok) throw new Error(planned.error ?? "carousel copy failed");
  models.push(planned.model.label);
  plan = parseJson<StyledPlan>(planned.text, "the copy");
  if (!plan.slides?.length) throw new Error("The carousel plan has no slides.");
  await fs.writeFile(planFile, JSON.stringify(plan, null, 2), "utf8");
  }

  // Photos from an earlier run (or copied in by hand) are reused, so a retry or a
  // re-render (another language, new copy) costs no searching or image generation.
  const photosFile = path.join(work, "photos.json");
  const cached = await fs
    .readFile(photosFile, "utf8")
    .then((text) => JSON.parse(text) as { files: Record<string, string>; used: OpenPhoto[]; generated: string[] })
    .catch(() => undefined);
  const used: OpenPhoto[] = cached?.used ?? [];
  const files: Record<string, string> = {};
  const generated: string[] = cached?.generated ?? [];
  if (cached) {
    for (const [key, name] of Object.entries(cached.files)) {
      const file = path.join(work, name);
      if (await fs.stat(file).then(() => true, () => false)) files[key] = file;
    }
  }
  const complete =
    cached !== undefined &&
    plan.slides.every((slide, index) =>
      Array.from({ length: photoCount(slide) }, (_, n) => `${index + 1}-${n + 1}`).every((key) => files[key])
    );

  if (!complete) {
  for (const key of Object.keys(files)) delete files[key];
  used.length = 0;
  generated.length = 0;
  // 2. Candidates from Openverse, one contact sheet per slide.
  const candidates = new Map<string, OpenPhoto>();
  const asks: Record<string, number> = {};
  for (const [index, slide] of plan.slides.entries()) {
    asks[String(index + 1)] = photoCount(slide);
    const found: OpenPhoto[] = [];
    const cover = slide.role === "cover";
    for (const query of slide.photoQueries.slice(0, 4)) {
      const size = cover ? { minHeight: 675, minWidth: 540 } : { minHeight: 1000, minWidth: 700 };
      for (const photo of await searchPhotos(query, { limit: 5, ...size }).catch(() => [])) {
        if (!found.some((item) => item.id === photo.id)) found.push(photo);
      }
    }
    const thumbs: string[] = [];
    for (const photo of found.slice(0, 16)) {
      candidates.set(photo.id, photo);
      const file = await downloadPhoto(photo, path.join(work, "candidates"), photo.id, true).catch(() => undefined);
      if (file) thumbs.push(file);
    }
    if (thumbs.length) await deps.sheet(path.join(work, `candidates-${index + 1}.jpg`), 4, 260, thumbs);
  }

  // 3. A vision pass picks the photos.
  const picked = await deps.hub.run(
    { kind: "design", complexity: 2, reason: "photo selection" },
    {
      prompt: `${PICK_PROMPT}\n\nSlides and how many photos each needs:\n${plan.slides
        .map((slide, index) => `${index + 1}. ${slide.role} (${asks[String(index + 1)]} photo): ${JSON.stringify(slide.copy).slice(0, 200)}`)
        .join("\n")}`,
      cwd: work,
      access: "read",
      timeoutMs: 6 * 60_000,
      maxTurns: 20
    },
    "claude:sonnet"
  );
  if (!picked.ok) throw new Error(picked.error ?? "photo selection failed");
  models.push(picked.model.label);
  let choice: Record<string, { ids?: string[]; generate?: string[] }>;
  try {
    choice = parseJson<Record<string, { ids?: string[]; generate?: string[] }>>(picked.text, "the photo choice");
  } catch {
    // No usable answer: take the first candidates, generate the rest.
    choice = {};
  }

  // 4. Full-size photos, downscaled for the page; credits collected.
  for (const [index, slide] of plan.slides.entries()) {
    const slot = String(index + 1);
    const need = asks[slot]!;
    const entry = choice[slot] ?? {};
    const ids = (entry.ids ?? []).map((id) => id.replace(/\.jpg$/, "")).filter((id) => candidates.has(id)).slice(0, need);
    let n = 0;
    for (const id of ids) {
      const photo = candidates.get(id)!;
      const key = `${index + 1}-${++n}`;
      const file = await downloadPhoto(photo, work, `photo-${key}`).catch(() => undefined);
      if (!file) {
        n -= 1;
        continue;
      }
      await sips(["-Z", "1600", file]).catch(() => undefined);
      files[key] = file;
      if (!used.some((item) => item.id === photo.id)) used.push(photo);
    }
    // Missing photos are generated (Codex image generation) in the same candid look.
    const prompts = [...(entry.generate ?? []), ...slide.photoQueries];
    while (n < need) {
      const prompt = prompts.shift() ?? slide.photoQueries[0] ?? "candid student life photo";
      const key = `${index + 1}-${++n}`;
      const target = path.join(work, `gen-${key}`);
      const result = await deps.hub.run(
        { kind: "image", complexity: 2, reason: "carousel photo" },
        {
          prompt: `A candid, natural-light, phone-camera photo in a Pinterest aesthetic (not corporate stock, no text, no logos, no recognizable real person). Vertical 4:5. ${prompt}`,
          cwd: target,
          access: "write",
          image: true,
          timeoutMs: 6 * 60_000
        }
      );
      const image = (await fs.readdir(target).catch(() => [] as string[])).find((file) => /\.(png|jpe?g|webp)$/i.test(file));
      if (!result.ok || !image) throw new Error(`Could not get a photo for slide ${slot}: ${result.error ?? "no image"}`);
      const file = path.join(work, `photo-${key}.jpg`);
      await sips(["-s", "format", "jpeg", path.join(target, image), "--out", file]);
      await sips(["-Z", "1600", file]).catch(() => undefined);
      files[key] = file;
      generated.push(`slide ${slot}: ${prompt}`);
    }
  }
  await fs.writeFile(
    photosFile,
    JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([key, file]) => [key, path.basename(file)])), used, generated }, null, 2),
    "utf8"
  );
  }

  // 5. HTML per slide, following the style's design system.
  const laid = await deps.hub.run(
    { kind: "design", complexity: 3, reason: "styled carousel layout" },
    {
      prompt: `${HTML_PROMPT}\n\nStyle skill: ${skill.split("/")[1]}\nPhotos available: ${Object.keys(files)
        .map((key) => `photo-${key}.jpg`)
        .join(", ")}\n\nSlides (copy is final, do not rewrite it):\n${JSON.stringify(plan.slides.map((slide) => ({ role: slide.role, copy: slide.copy })), null, 1)}`,
      cwd: work,
      access: "read",
      timeoutMs: 10 * 60_000,
      maxTurns: 20,
      skills: [skill]
    }
  );
  if (!laid.ok) throw new Error(laid.error ?? "carousel layout failed");
  models.push(laid.model.label);
  const { slides: pages } = parseJson<{ slides: string[] }>(laid.text, "the layout");
  // The layout is kept (with photo placeholders) so one slide can be fixed and re-rendered later.
  await fs.mkdir(path.join(work, "slides"), { recursive: true });
  await Promise.all(
    pages.map((page, index) =>
      fs.writeFile(path.join(work, "slides", `slide-${String(index + 1).padStart(2, "0")}.html`), page, "utf8")
    )
  );
  const dataUris: Record<string, string> = {};
  for (const [key, file] of Object.entries(files)) {
    dataUris[key] = `data:image/jpeg;base64,${(await fs.readFile(file)).toString("base64")}`;
  }
  const html = pages.map((page) =>
    page.replace(/\{\{photo:([\w-]+)\}\}/g, (_match, key: string) => dataUris[key] ?? "")
  );

  // 6. Render and file the draft for review.
  const folder = await vault.reviewFolder(plan.title, deps.now?.() ?? new Date());
  if (deps.renderPng) {
    const images = await deps.renderPng(html);
    await Promise.all(
      images.map((png, index) => fs.writeFile(path.join(folder.abs, `slide-${String(index + 1).padStart(2, "0")}.png`), png))
    );
  } else {
    await Promise.all(
      html.map((page, index) => fs.writeFile(path.join(folder.abs, `slide-${String(index + 1).padStart(2, "0")}.html`), page))
    );
  }
  const credits = [
    ...used.map((photo) => `- ${photo.attribution} — ${photo.landingUrl}`),
    ...generated.map((line) => `- ИИ-изображение (Codex / ChatGPT image generation), ${line} — отметьте «ИИ-информацию» в Instagram`)
  ].join("\n");
  const creditLine = used.length
    ? `\n\nФото: ${used.map((photo) => `${photo.creator} (${photo.license.toUpperCase()})`).join(", ")} via Openverse`
    : "";
  await fs.writeFile(
    path.join(folder.abs, "post.md"),
    `${toFrontmatter({ type: "contentDraft", format: "carousel", style: skill, channel: channel.slug, status: "review", models })}# ${plan.title}

${html.map((_, index) => `![[slide-${String(index + 1).padStart(2, "0")}.png]]`).join("\n")}

## Подпись

${plan.caption}${creditLine}

${(plan.hashtags ?? []).map((tag) => (tag.startsWith("#") ? tag : `#${tag}`)).join(" ")}

## Фото и лицензии

${credits || "- нет"}

> Реальные фото — с открытой лицензией (CC0 / CC BY / CC BY-SA); для CC BY и CC BY-SA авторы указаны в подписи («Фото: …»).
> ИИ-изображения отмечены выше — при публикации включите метку ИИ. Черновик: проверьте и публикуйте сами — Zaru ничего не публикует.

## Идея

${idea}
`,
    "utf8"
  );
  return { folder: folder.rel, slides: html.length, title: plan.title, photos: used, generated: generated.length, models };
}
