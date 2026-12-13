import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { parseFrontmatter, toFrontmatter } from "@zaru/memory";
import type { EngineHub } from "../engines/hub.js";
import { slugify } from "../jarvis/jarvisVault.js";
import type { MediaTools } from "./mediaTools.js";
import {
  clock,
  computeMetrics,
  detectCuts,
  framesAt,
  parseVtt,
  samplingPlan,
  transcriptText,
  type TranscriptLine,
  type VideoMetrics
} from "./styleStudy.js";

/**
 * Style skills: the user's own reference formats, learnt from example videos.
 *   Zaru AI/Skills/<style>/SKILL.md              the style as a reusable skill (Claude/Codex load it)
 *   Zaru AI/Skills/<style>/references/<id>.md    one breakdown per reference video (+ contact sheets)
 * Each new reference is analysed on its own, then SKILL.md is rebuilt from all of them,
 * so the skill gets sharper as references accumulate.
 */
export interface StyleStudyDeps {
  hub: EngineHub;
  media: MediaTools;
  /** <Vault>/<managed>/Skills */
  skillsRoot: string;
  /** Scratch for downloads and frames (outside the Vault). */
  workRoot: string;
  transcribe: (wavFile: string) => Promise<string>;
  /** Apple Vision OCR of an image (text lines); optional. */
  ocr?: (imageFile: string) => Promise<string>;
}

/** Skills that shape how the analyst looks at a video and writes the recipe. */
export const STUDY_SKILLS = [
  "youtube-agent-skill/yt-script",
  "youtube-agent-skill/yt-retention",
  "youtube-agent-skill/yt-edit",
  "youtube-agent-skill/yt-shorts",
  "youtube-agent-skill/yt-package",
  "content-principles/content-principles"
];

/** What Zaru can produce with, so recipes map onto real tools. */
const TOOLBOX = `Production tools available to the user's agents:
- Script & packaging: youtube-agent-skill (yt-script hook formulas, yt-package title+thumbnail, yt-retention, yt-shorts, yt-edit EDL), content-principles, humanizer.
- Voice-over: local TTS — Kokoro (natural English: bm_george, bm_lewis, am_michael…), Piper (Russian). Speech rate is adjustable.
- Images: Codex image generation (ChatGPT plan) for characters, mascots in many poses/emotions, props, thumbnails; collage-design for cut-and-layer collage from open-licensed archives (Openverse, Wikimedia).
- Animation in code: claude-animation-skills (stick-figure, kurzgesagt, zach-d-films 3D what-if, graph, map-route, dan-koe, low-poly…), claude-animated-shorts (2D characters in 3D world), Remotion/three.js.
- Sound: earshot (sound effects, whooshes, pops), real-sound (licensed soundtracks).
- Edit & render: ffmpeg (cuts, overlays, blurred 9:16 fill, captions burn-in, picture-in-picture), word-level captions from local Whisper timestamps.
- The user supplies source footage (e.g. film clips) themselves; Zaru never re-uploads someone else's video as is.`;

const REFERENCE_PROMPT = `You are studying ONE reference video for the user's faceless YouTube channel so it can be turned
into a reusable style skill. Use your skills (yt-script, yt-retention, yt-edit, yt-shorts, yt-package,
content-principles) as lenses. Look at the contact sheets in this folder (sheet-hook.jpg = the opening,
sheet-body-*.jpg = the rest, labelled with timestamps); open single frames in frames/ when you need detail.
Use the measured metrics as facts. Write in Russian, Markdown, with these sections:

# <format name, 3–6 words>
## Паспорт
(channel, length, views, format, niche, measured pace: cuts/min, median shot, words/min — quote the numbers)
## Крючок
(first 5–30 s: exact opening line, visual, why it grabs; hook formula name from yt-script if it matches)
## Структура и удержание
(beats with timestamps; retention devices: open loops, numbering, pattern interrupts, mid-roll CTA placement)
## Сценарий и голос
(narration style, sentence length, humour, pronouns, how facts are framed; 3–5 typical line templates)
## Визуальный язык
(layout, characters/mascots, overlays, text style and position, colour treatment, transitions, what is on screen while talking)
## Монтаж и звук
(cut rhythm, b-roll logic, zooms, SFX/music use)
## Упаковка
(title pattern, thumbnail logic if inferable, description/hashtags)
## Рецепт производства
(step-by-step how the user's agents would make this with the tools listed below; what the user must supply)
## Риски
(copyright/Content ID of source footage, platform policy, what to keep original)`;

const SKILL_PROMPT = `You write a Claude/Codex SKILL.md that lets an agent produce new videos in this style from a topic.
Base it ONLY on the reference breakdowns provided (they are the evidence; prefer patterns seen in several).
Output ONLY the file content, starting with YAML frontmatter:
---
name: <slug>
description: <one paragraph: what this style is and exactly when to use it ("Use when the user wants a … video for …")>
---
Then, in English (the agent reads English best; keep any Russian example lines as examples):
# <Style name>
## What it is (2–3 sentences + the measured pace targets as numbers)
## When to use / not use
## Script blueprint (hook formula, beat-by-beat structure with target timings, retention devices, CTA placement, line templates)
## Voice-over (tone, words-per-minute target, sentence rhythm, TTS settings with the available voices)
## Visual system (layout, character/mascot spec if any, overlays, captions spec: font weight, case, colour, outline, position, words per caption)
## Edit spec (cut rhythm targets, b-roll rules, zooms, transitions, SFX cues)
## Production pipeline (numbered steps mapping to the available tools; which files to produce; ffmpeg/Remotion notes)
## Packaging (title patterns, thumbnail rules)
## Quality checklist (concrete, checkable items)
## Guardrails (source footage rights, no re-uploads, AI-image disclosure where required, no invented facts)
Be specific and quantitative; no filler.`;

const CAROUSEL_SKILL_PROMPT = `You write a Claude/Codex SKILL.md that lets the Creator agent make NEW Instagram carousels in this
style on any topic. Base it ONLY on the reference breakdowns (and knowledge notes, if given). The Creator renders each slide
as HTML/CSS at 1080×1350 via Electron and can generate illustrations/characters with Codex image generation.
Output ONLY the file content, starting with YAML frontmatter (name, description: what the style is and exactly when to use it).
Then, in English (keep Russian example lines as examples):
# <Style name>
## What it is (2–3 sentences; who it suits: personal / business / faceless)
## When to use / not use
## Slide blueprint (number of slides, role of each slide, swipe mechanics, words per slide targets)
## Copy rules (cover formulas, line templates, tone, formatting: numbering, highlights, emojis)
## Design system (exact enough to code: canvas 1080×1350, margins, grid, backgrounds, font stacks, sizes px, weights,
   line-heights, colour palette hex, highlight/underline styles, imagery & character spec, recurring elements)
## Slide templates (cover, content variants, list, comparison, quote, CTA — each as a layout recipe; include a minimal
   HTML/CSS snippet for the cover and one content slide)
## Caption & CTA
## Production pipeline (numbered steps with the available tools; files to produce)
## Quality checklist
## Guardrails (adapt, never copy text/design 1:1; image licences; AI-image disclosure; real-person likeness only with consent)
Be specific and quantitative; no filler.`;

function run(command: string, args: string[], cwd: string, timeoutMs = 900_000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(command, args, { cwd, timeout: timeoutMs, maxBuffer: 16_000_000 }, (error, stdout, stderr) =>
      error ? reject(new Error((stderr || error.message).trim().split("\n").slice(-2).join(" "))) : resolve(stdout)
    )
  );
}

async function exists(file: string): Promise<boolean> {
  return fs.stat(file).then(() => true).catch(() => false);
}

/** Downloads video (+ captions when available) into `dir`; captions failing is not fatal. */
async function download(url: string, dir: string, ytDlp: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const base = ["--no-playlist", "-q", "--merge-output-format", "mp4", "--write-info-json", "-o", "video.%(ext)s"];
  const format = ["-f", "bv*[height<=1280][ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b"];
  try {
    await run(ytDlp, [...base, ...format, "--write-auto-subs", "--write-subs", "--sub-langs", "en.*,en,ru.*,ru", "--sub-format", "vtt", url], dir);
  } catch {
    // Subtitle endpoints rate-limit often; retry for the video alone.
  }
  if (!(await exists(path.join(dir, "video.mp4")))) await run(ytDlp, [...base, ...format, url], dir);
}

export interface StudyResult {
  style: string;
  reference: string;
  title: string;
  medium: "video" | "carousel";
  metrics: VideoMetrics | CarouselMetrics;
  skillUpdated: boolean;
  knowledge?: string;
}

export interface CarouselMetrics {
  slides: number;
  aspect: string;
  wordsPerSlide: number;
  maxWordsPerSlide: number;
  captionWords: number;
}

export interface StudyOptions {
  /** The user's own words about this reference ("great for business accounts"). */
  note?: string;
  /** Also extract the creator's advice (what they teach) into Content/Knowledge. */
  knowledge?: boolean;
  /** Skip rebuilding SKILL.md (when several references of one style are studied in a row). */
  skipSynthesis?: boolean;
}

interface PostInfo {
  _type?: string;
  title?: string;
  channel?: string;
  uploader?: string;
  view_count?: number;
  like_count?: number;
  duration?: number;
  description?: string;
  tags?: string[];
  upload_date?: string;
  entries?: Array<{ formats?: unknown[]; thumbnails?: Array<{ url?: string }> }>;
}

export function referenceId(url: string): string {
  return url.match(/(?:v=|shorts\/|youtu\.be\/|reels?\/|\/p\/)([\w-]{6,})/)?.[1] ?? slugify(url, 20);
}

/** Instagram carousel = a "playlist" whose entries are images (no video formats). */
export function isImageCarousel(info: PostInfo): boolean {
  return info._type === "playlist" && Boolean(info.entries?.length) && info.entries!.every((entry) => !entry.formats?.length);
}

/** The full-size image of a carousel entry: the thumbnail without a size/crop marker. */
export function fullSizeImage(thumbnails: Array<{ url?: string }> = []): string | undefined {
  const urls = thumbnails.map((thumbnail) => thumbnail.url ?? "").filter(Boolean);
  return (
    urls.find((url) => /stp=dst-[a-z]+_e\d+_tt\d+/.test(url) && !/_[sp]\d+x\d+/.test(url)) ??
    urls.at(-1)
  );
}

async function probe(url: string, dir: string, ytDlp: string): Promise<PostInfo> {
  const cached = path.join(dir, "probe.json");
  const existing = await fs.readFile(cached, "utf8").catch(() => "");
  if (existing) return JSON.parse(existing) as PostInfo;
  await fs.mkdir(dir, { recursive: true });
  const json = await run(ytDlp, ["-J", "--ignore-no-formats-error", "--no-warnings", url], dir, 180_000);
  await fs.writeFile(cached, json, "utf8");
  return JSON.parse(json) as PostInfo;
}

export async function studyReference(
  url: string,
  style: string,
  deps: StyleStudyDeps,
  options: StudyOptions = {}
): Promise<StudyResult> {
  const ytDlp = await deps.media.ytDlp();
  if (!ytDlp) throw new Error("yt-dlp is not installed (brew install yt-dlp).");
  const styleSlug = slugify(style, 40);
  const id = referenceId(url);
  const dir = path.join(deps.workRoot, id);
  const info = await probe(url, dir, ytDlp);
  const study = isImageCarousel(info)
    ? await studyCarousel(url, id, dir, info, deps, options)
    : await studyVideo(url, id, dir, ytDlp, info, deps, options);

  const refDir = path.join(deps.skillsRoot, styleSlug, "references");
  await fs.mkdir(refDir, { recursive: true });
  const title = study.text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? info.title ?? id;
  const sheetLinks: string[] = [];
  for (const sheet of study.sheets) {
    const name = `${id}-${path.basename(sheet)}`;
    await fs.copyFile(path.join(dir, sheet), path.join(refDir, name));
    sheetLinks.push(`![[${name}]]`);
  }
  await fs.writeFile(
    path.join(refDir, `${id}.md`),
    `${toFrontmatter({
      type: "styleReference",
      style: styleSlug,
      medium: study.medium,
      url,
      title: info.title ?? "",
      channel: info.channel ?? info.uploader ?? "",
      views: info.view_count ?? null,
      note: options.note ?? "",
      analyzed_at: new Date().toISOString(),
      model: study.model,
      metrics: study.metrics
    })}${study.text.trim()}\n\n## Раскадровка\n\n${sheetLinks.join("\n")}\n`,
    "utf8"
  );
  const knowledge = options.knowledge ? await extractKnowledge(url, id, info, study.transcript, deps) : undefined;
  const skillUpdated = options.skipSynthesis ? false : await synthesizeStyleSkill(styleSlug, deps);
  return {
    style: styleSlug,
    reference: path.posix.join("Skills", styleSlug, "references", `${id}.md`),
    title,
    medium: study.medium,
    metrics: study.metrics,
    skillUpdated,
    ...(knowledge ? { knowledge } : {})
  };
}

interface StudyOutput {
  medium: "video" | "carousel";
  text: string;
  model: string;
  sheets: string[];
  metrics: VideoMetrics | CarouselMetrics;
  transcript: string;
}

/** Breakdown model: Sonnet sees frames well and costs a fraction of Opus; Opus writes the skill. */
const ANALYSIS_MODEL = "claude:sonnet";

async function studyVideo(
  url: string,
  id: string,
  dir: string,
  ytDlp: string,
  info: PostInfo,
  deps: StyleStudyDeps,
  options: StudyOptions
): Promise<StudyOutput> {
  if (!(await exists(path.join(dir, "video.mp4")))) await download(url, dir, ytDlp);
  const video = path.join(dir, "video.mp4");
  const { duration, width, height } = await deps.media.info(video);

  // Transcript: captions when present, otherwise local Whisper.
  let transcript: TranscriptLine[] = [];
  const vtt = (await fs.readdir(dir)).find((file) => file.endsWith(".vtt"));
  if (vtt) transcript = parseVtt(await fs.readFile(path.join(dir, vtt), "utf8"));
  if (!transcript.length) {
    const text = await deps.transcribe(await deps.media.audio(video, path.join(dir, "audio.wav")));
    transcript = text ? [{ start: 0, text }] : [];
  }

  const cuts = await detectCuts(video);
  const metrics = computeMetrics({ duration, width, height, cuts, transcript });
  const plan = samplingPlan(duration, metrics.format);
  const hook = await framesAt(video, path.join(dir, "frames", "hook"), plan.hook);
  const body = await framesAt(video, path.join(dir, "frames", "body"), plan.body);
  const sheets = await contactSheets(deps.media, dir, hook, body, metrics.format);
  const text = transcriptText(transcript, metrics.format === "short" ? 5 : 20);

  const analysis = await deps.hub.run(
    { kind: "research", complexity: 3, reason: "style reference study" },
    {
      prompt: `${REFERENCE_PROMPT}\n\n${TOOLBOX}\n\nVideo: ${info.title ?? id} — ${info.channel ?? info.uploader ?? "?"}, ${info.view_count ?? "?"} views, uploaded ${info.upload_date ?? "?"}\nURL: ${url}\n${options.note ? `The user's note about this reference: ${options.note}\n` : ""}Tags: ${(info.tags ?? []).slice(0, 15).join(", ")}\nDescription: ${(info.description ?? "").slice(0, 600)}\n\nMeasured metrics: ${JSON.stringify(metrics)}\nCut times (s): ${cuts
        .slice(0, 120)
        .map((cut) => cut.toFixed(1))
        .join(", ")}\n\nContact sheets: ${sheets.join(", ")}\n\nTranscript:\n${text.slice(0, 30_000)}`,
      cwd: dir,
      access: "read",
      timeoutMs: 15 * 60_000,
      maxTurns: 30,
      skills: STUDY_SKILLS
    },
    ANALYSIS_MODEL
  );
  if (!analysis.ok) throw new Error(analysis.error ?? "reference analysis failed");
  return { medium: "video", text: analysis.text, model: analysis.model.label, sheets, metrics, transcript: text };
}

const CAROUSEL_REFERENCE_PROMPT = `You are studying ONE Instagram carousel for the user so its format can become a reusable style
skill. Look at every slide image in slides/ (slide-01.jpg …) and at sheet-slides.jpg; OCR text of each slide is given
below. Use the skills instagram-agent-skill (ig-carousel, ig-caption) and content-principles as lenses.
Write in Russian, Markdown, with these sections:
# <format name, 3–6 words>
## Паспорт
(author, slides, aspect, words per slide, caption length — quote the measured numbers; niche; who it suits)
## Обложка-крючок
(exact cover text, its formula, layout and why it stops the scroll)
## Структура слайдов
(slide-by-slide roles: hook, setup, items, proof, recap, CTA; how each slide makes you swipe)
## Текст и голос
(tone, sentence length, formatting tricks: numbering, highlights, arrows, handwriting, emojis; 3–5 line templates)
## Визуальная система
(be precise enough to rebuild in HTML/CSS: canvas, margins, grid, background (colour hex / texture / photo),
font families (closest common fonts), sizes in px at 1080 wide, weights, colours hex, highlight style,
illustrations/photos/characters and their style, recurring UI elements like page numbers, handles, swipe cues)
## Подпись и CTA
(caption structure, hook line before "...more", keyword CTA, hashtags)
## Почему это работает
(saves/shares/comments drivers)
## Рецепт производства
(how the user's agents rebuild this with the tools below; what the user must supply)
## Риски
(copying vs adapting, image licences, AI-image disclosure, likeness of real people)`;

async function studyCarousel(
  url: string,
  id: string,
  dir: string,
  info: PostInfo,
  deps: StyleStudyDeps,
  options: StudyOptions
): Promise<StudyOutput> {
  const slidesDir = path.join(dir, "slides");
  await fs.mkdir(slidesDir, { recursive: true });
  const slides: string[] = [];
  for (const [index, entry] of (info.entries ?? []).entries()) {
    const image = fullSizeImage(entry.thumbnails);
    if (!image) continue;
    const file = path.join(slidesDir, `slide-${String(index + 1).padStart(2, "0")}.jpg`);
    if (!(await exists(file))) {
      const response = await fetch(image);
      if (!response.ok) continue;
      await fs.writeFile(file, Buffer.from(await response.arrayBuffer()));
    }
    slides.push(file);
  }
  if (!slides.length) throw new Error("Could not download the carousel slides.");
  const ocr: string[] = [];
  for (const slide of slides) ocr.push(deps.ocr ? (await deps.ocr(slide).catch(() => "")).trim() : "");
  const { width, height } = await imageSize(slides[0]!).catch(() => ({ width: 0, height: 0 }));
  const words = ocr.map((text) => text.split(/\s+/).filter(Boolean).length);
  const metrics: CarouselMetrics = {
    slides: slides.length,
    aspect: width && height ? `${width}×${height}` : "?",
    wordsPerSlide: Math.round(words.reduce((sum, value) => sum + value, 0) / slides.length),
    maxWordsPerSlide: Math.max(...words),
    captionWords: (info.description ?? "").split(/\s+/).filter(Boolean).length
  };
  await deps.media.sheet(path.join(dir, "sheet-slides.jpg"), Math.min(5, slides.length), 300, slides);
  const slideText = ocr.map((text, index) => `--- slide ${index + 1} ---\n${text || "(no text)"}`).join("\n");
  const analysis = await deps.hub.run(
    { kind: "design", complexity: 3, reason: "carousel reference study" },
    {
      prompt: `${CAROUSEL_REFERENCE_PROMPT}\n\n${TOOLBOX}\n- Carousels: the Creator renders slides as HTML/CSS at 1080×1350 (Electron), so any layout and typography can be rebuilt; illustrations and characters come from Codex image generation.\n\nPost by ${info.channel ?? info.uploader ?? "?"} · ${info.like_count ?? "?"} likes\nURL: ${url}\n${options.note ? `The user's note about this reference: ${options.note}\n` : ""}Measured: ${JSON.stringify(metrics)}\n\nCaption:\n${(info.description ?? "").slice(0, 3000)}\n\nSlide text (OCR):\n${slideText.slice(0, 20_000)}`,
      cwd: dir,
      access: "read",
      timeoutMs: 12 * 60_000,
      maxTurns: 30,
      skills: ["instagram-agent-skill/ig-carousel", "instagram-agent-skill/ig-caption", "content-principles/content-principles"]
    },
    ANALYSIS_MODEL
  );
  if (!analysis.ok) throw new Error(analysis.error ?? "carousel analysis failed");
  return {
    medium: "carousel",
    text: analysis.text,
    model: analysis.model.label,
    sheets: ["sheet-slides.jpg"],
    metrics,
    transcript: `${info.description ?? ""}\n\n${slideText}`
  };
}

const KNOWLEDGE_PROMPT = `Extract what this creator TEACHES (their advice, rules, frameworks, numbers) from the transcript
or slides below, as a knowledge note for the user's content team. Ignore the video's own style; capture the lessons.
Reply in Russian Markdown:
first line exactly: applies_to: <comma-separated from: carousel, reels, shorts, youtube, talking-head, captions, hooks, growth>
then "# <topic>", then concise sections with concrete, actionable rules (quote numbers and examples), then
"## Как применить у нас" mapping the advice to the user's channels. Do not invent anything not in the source.`;

async function extractKnowledge(
  url: string,
  id: string,
  info: PostInfo,
  transcript: string,
  deps: StyleStudyDeps
): Promise<string | undefined> {
  if (!transcript.trim()) return undefined;
  const result = await deps.hub.run(
    { kind: "research", complexity: 2, reason: "knowledge extraction" },
    {
      prompt: `${KNOWLEDGE_PROMPT}\n\nSource: ${info.title ?? id} by ${info.channel ?? info.uploader ?? "?"} (${url})\n\n${transcript.slice(0, 30_000)}`,
      cwd: path.join(deps.workRoot, "_knowledge"),
      access: "none",
      timeoutMs: 6 * 60_000,
      maxTurns: 3
    },
    ANALYSIS_MODEL
  );
  if (!result.ok) return undefined;
  const appliesTo = (result.text.match(/^applies_to:\s*(.+)$/m)?.[1] ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  const body = result.text.replace(/^applies_to:.*\n+/m, "").trim();
  const title = body.match(/^#\s+(.+)$/m)?.[1] ?? id;
  const knowledgeDir = path.join(deps.skillsRoot, "..", "Content", "Knowledge");
  await fs.mkdir(knowledgeDir, { recursive: true });
  const name = `${slugify(title, 50)}.md`;
  await fs.writeFile(
    path.join(knowledgeDir, name),
    `${toFrontmatter({ type: "contentKnowledge", applies_to: appliesTo, source: url, author: info.channel ?? info.uploader ?? "" })}${body}\n`,
    "utf8"
  );
  return path.posix.join("Content", "Knowledge", name);
}

async function contactSheets(
  media: MediaTools,
  dir: string,
  hook: string[],
  body: string[],
  format: "short" | "long"
): Promise<string[]> {
  const columns = format === "short" ? 6 : 4;
  const width = format === "short" ? 220 : 320;
  const sheets: Array<{ name: string; frames: string[] }> = [{ name: "sheet-hook.jpg", frames: hook }];
  for (let index = 0; index < body.length; index += 24) {
    sheets.push({ name: `sheet-body-${index / 24 + 1}.jpg`, frames: body.slice(index, index + 24) });
  }
  const written: string[] = [];
  for (const sheet of sheets.filter((item) => item.frames.length)) {
    await media.sheet(path.join(dir, sheet.name), columns, width, sheet.frames);
    written.push(sheet.name);
  }
  return written;
}

/** Rebuilds SKILL.md for a style from all of its reference breakdowns. */
export async function synthesizeStyleSkill(styleSlug: string, deps: StyleStudyDeps): Promise<boolean> {
  const styleDir = path.join(deps.skillsRoot, styleSlug);
  const refDir = path.join(styleDir, "references");
  const files = (await fs.readdir(refDir).catch(() => [] as string[])).filter((file) => file.endsWith(".md"));
  if (!files.length) return false;
  const parsed = await Promise.all(
    files.sort().map(async (file) => parseFrontmatter(await fs.readFile(path.join(refDir, file), "utf8")))
  );
  const references = parsed.map(
    ({ frontmatter, body }, index) =>
      `### Reference: ${String(frontmatter.title || files[index])} (${String(frontmatter.channel ?? "")})\n${frontmatter.note ? `User's note: ${String(frontmatter.note)}\n` : ""}Metrics: ${JSON.stringify(frontmatter.metrics ?? {})}\n\n${body.replace(/## Раскадровка[\s\S]*$/, "").trim()}`
  );
  const carousel = parsed.some(({ frontmatter }) => frontmatter.medium === "carousel");
  // Knowledge notes (what creators teach) that apply to this medium sharpen the skill too.
  const knowledgeDir = path.join(deps.skillsRoot, "..", "Content", "Knowledge");
  const knowledge: string[] = [];
  for (const file of (await fs.readdir(knowledgeDir).catch(() => [] as string[])).filter((name) => name.endsWith(".md"))) {
    const note = parseFrontmatter(await fs.readFile(path.join(knowledgeDir, file), "utf8"));
    const applies = Array.isArray(note.frontmatter.applies_to) ? note.frontmatter.applies_to.map(String) : [];
    if (applies.includes(carousel ? "carousel" : "youtube") || (!carousel && applies.some((item) => ["shorts", "reels", "talking-head", "hooks"].includes(item)))) {
      knowledge.push(`### Knowledge: ${file}\n${note.body.slice(0, 6000)}`);
    }
  }
  const previous = await fs.readFile(path.join(styleDir, "SKILL.md"), "utf8").catch(() => "");
  const result = await deps.hub.run(
    { kind: "reasoning", complexity: 3, reason: "style skill synthesis" },
    {
      prompt: `${carousel ? CAROUSEL_SKILL_PROMPT : SKILL_PROMPT}\n\nSkill slug: ${styleSlug}\n\n${TOOLBOX}\n\n${knowledge.length ? `Knowledge notes:\n${knowledge.join("\n\n").slice(0, 15_000)}\n\n` : ""}${
        previous ? `Current SKILL.md (update it, keep what still holds):\n${previous.slice(0, 12_000)}\n\n` : ""
      }Reference breakdowns (${references.length}):\n\n${references.join("\n\n---\n\n").slice(0, 60_000)}`,
      cwd: path.join(deps.workRoot, "_synthesis"),
      access: "none",
      timeoutMs: 10 * 60_000,
      maxTurns: 3
    },
    "claude:opus"
  );
  if (!result.ok) throw new Error(result.error ?? "skill synthesis failed");
  let skill = result.text.trim().replace(/^```(?:markdown|md)?\s*/i, "").replace(/```\s*$/, "").trim();
  if (!skill.startsWith("---")) {
    skill = `---\nname: ${styleSlug}\ndescription: Faceless video style learnt from ${references.length} reference(s).\n---\n${skill}`;
  }
  // The folder name is the skill's id; keep frontmatter name in sync with it.
  skill = skill.replace(/^(---\n[\s\S]*?)^name:.*$/m, `$1name: ${styleSlug}`);
  await fs.writeFile(
    path.join(styleDir, "SKILL.md"),
    `${skill}\n\n<!-- Built by Zaru from ${references.length} reference(s) in references/ on ${new Date().toISOString().slice(0, 10)}. Edit freely; the next reference updates it. -->\n`,
    "utf8"
  );
  return true;
}

export function describeMetrics(metrics: VideoMetrics | CarouselMetrics): string {
  if ("slides" in metrics) {
    return `${metrics.slides} слайдов ${metrics.aspect}, ~${metrics.wordsPerSlide} слов на слайд, подпись ${metrics.captionWords} слов`;
  }
  return `${clock(metrics.duration)}, ${metrics.cutsPerMinute} склеек/мин (план ~${metrics.medianShotSec} с), ${metrics.wordsPerMinute} слов/мин`;
}

async function imageSize(file: string): Promise<{ width: number; height: number }> {
  const out = await run("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", file], path.dirname(file), 20_000);
  return {
    width: Number(out.match(/pixelWidth:\s*(\d+)/)?.[1] ?? 0),
    height: Number(out.match(/pixelHeight:\s*(\d+)/)?.[1] ?? 0)
  };
}
