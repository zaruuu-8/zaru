// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ContentVault, findVideoUrl, weekKey } from "./contentVault.js";
import {
  analyzeReference,
  createCarousel,
  parseCarousel,
  parsePlanItems,
  weeklyPlan,
  type ContentDeps
} from "./contentPipeline.js";
import { renderCarouselHtml } from "./carousel.js";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob, EngineResult } from "../engines/types.js";
import type { MediaTools } from "./mediaTools.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function setup() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-content-")));
  roots.push(root);
  const vault = new ContentVault(path.join(root, "vault", "Zaru AI"));
  await vault.ensureSetup();
  return { root, vault };
}

function fakeHub(reply: (job: EngineJob) => string): { hub: EngineHub; jobs: EngineJob[] } {
  const jobs: EngineJob[] = [];
  const claude: EngineAdapter = {
    id: "claude",
    label: "fake",
    detect: async () => ({ id: "claude", label: "Claude", installed: true, signedIn: true, detail: "" }),
    run: async (job): Promise<EngineResult> => {
      jobs.push(job);
      return { ok: true, text: reply(job), durationMs: 1 };
    }
  };
  return { hub: new EngineHub(async () => undefined, [claude]), jobs };
}

describe("content vault", () => {
  it("sets up channels, keeps an inbox and finds video links", async () => {
    const { vault, root } = await setup();
    const channels = await vault.channels();
    expect(channels.map((channel) => channel.slug)).toEqual(["personal-blog"]);
    expect(channels[0]!.voice).toContain("студент-инженер");
    expect(channels[0]!.colors.accent).toBe("#5ad1ff");

    const url = findVideoUrl("глянь https://www.instagram.com/reel/DAbc123_x/?igsh=1 крутой формат")!;
    expect(url).toBe("https://www.instagram.com/reel/DAbc123_x/?igsh=1");
    expect(findVideoUrl("https://example.com/video")).toBeUndefined();
    expect(await vault.addToInbox(url, "крутой формат")).toBe(true);
    expect(await vault.addToInbox(url)).toBe(false);
    await fs.writeFile(path.join(vault.contentRoot, "Inbox", "my clip.mp4"), "x");
    const inbox = await vault.inbox();
    expect(inbox.map((item) => [item.source, item.status])).toEqual([
      [url, "pending"],
      ["Content/Inbox/my clip.mp4", "pending"]
    ]);
    expect(vault.localVideo("Content/Inbox/my clip.mp4")).toBe(path.join(vault.contentRoot, "Inbox", "my clip.mp4"));
    expect(vault.localVideo("Content/Inbox/../../secret.mp4")).toBeUndefined();
    await vault.markInbox(url, "done", "[[ref]]");
    expect((await vault.inbox())[0]).toMatchObject({ status: "done", note: "крутой формат" });
    expect(root).toBeTruthy();
  });

  it("computes ISO week keys", () => {
    expect(weekKey(new Date(2026, 10, 28))).toBe("2026-W48");
    expect(weekKey(new Date(2027, 0, 1))).toBe("2026-W53");
  });
});

describe("strategist", () => {
  it("analyses a dropped video into a reference card and marks it done", async () => {
    const { vault } = await setup();
    const video = path.join(vault.contentRoot, "Inbox", "ref.mp4");
    await fs.writeFile(video, "x");
    const media = {
      info: async () => ({ duration: 30, width: 720, height: 1280 }),
      frames: async (_video: string, dir: string) => {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(path.join(dir, "sheet.jpg"), "jpg");
        return { frames: [path.join(dir, "frame_01_002.0s.jpg")], sheet: path.join(dir, "sheet.jpg") };
      },
      audio: async (_video: string, wav: string) => wav,
      download: async () => {
        throw new Error("should not download local files");
      }
    } as unknown as MediaTools;
    const { hub, jobs } = fakeHub(() => "# Три ошибки за 30 секунд\n**Ниша:** учёба\n## Крючок (0–3 с)\nЦифра на экране");
    const deps: ContentDeps = {
      vault,
      hub,
      media,
      transcribe: async () => "сегодня три ошибки",
      workRoot: path.join(vault.contentRoot, "..", "..", "work")
    };
    const [item] = await vault.inbox();
    const result = await analyzeReference(item!, deps);
    expect(result).toMatchObject({ ok: true, title: "Три ошибки за 30 секунд" });
    expect(jobs[0]!.model).toBe("sonnet");
    expect(jobs[0]!.access).toBe("read");
    expect(jobs[0]!.prompt).toContain("сегодня три ошибки");
    expect(jobs[0]!.prompt).toContain("Личный блог");
    const card = await fs.readFile(path.join(vault.contentRoot, "..", result.reference!), "utf8");
    expect(card).toContain("source: Content/Inbox/ref.mp4");
    expect(card).toContain("![[три-ошибки-за-30-секунд-sheet.jpg]]");
    expect((await vault.inbox())[0]!.status).toBe("done");
  });

  it("writes a weekly plan with machine-readable posts", async () => {
    const { vault } = await setup();
    const { hub, jobs } = fakeHub(
      () =>
        '# Контент-план\n## Личный блог\n### Пн — carousel: AI для учёбы\n\n```json\n[{"id":"p1","channel":"personal-blog","day":"Пн","format":"carousel","title":"AI для учёбы","hook":"10 часов","outline":["a"],"caption":"c","hashtags":["ai"],"assets":[]}]\n```'
    );
    const plan = await weeklyPlan({
      vault,
      hub,
      media: {} as MediaTools,
      transcribe: async () => "",
      workRoot: path.join(vault.contentRoot, "..", "..", "work"),
      now: () => new Date(2026, 10, 28)
    });
    expect(plan.week).toBe("2026-W49");
    expect(plan.items).toHaveLength(1);
    expect(jobs[0]!.model).toBe("opus");
    const markdown = await vault.readPlan("2026-W49");
    expect(markdown).toContain("type: contentPlan");
    expect(markdown).toContain('"title": "AI для учёбы"');
  });

  it("parses plan items defensively", () => {
    expect(parsePlanItems("no json")).toEqual([]);
    expect(parsePlanItems('```json\n[{"title":"x"},{"day":"Пн"},5]\n```')).toEqual([
      { id: "p1", channel: "", day: "", format: "reel", title: "x", hook: "", outline: [], caption: "", hashtags: [], assets: [] }
    ]);
  });
});

describe("creator", () => {
  it("designs a carousel and files the draft for review", async () => {
    const { vault } = await setup();
    const { hub, jobs } = fakeHub(() =>
      JSON.stringify({
        title: "5 AI-инструментов",
        slides: [
          { kind: "cover", heading: "5 AI-инструментов для учёбы", body: "" },
          { kind: "content", heading: "Perplexity", body: "Ищет **с источниками**" },
          { kind: "cta", heading: "Сохрани", body: "" }
        ],
        caption: "Подпись",
        hashtags: ["ai", "#учёба"]
      })
    );
    let rendered: string[] = [];
    const result = await createCarousel("AI-инструменты для учёбы", {
      vault,
      hub,
      media: {} as MediaTools,
      transcribe: async () => "",
      workRoot: path.join(vault.contentRoot, "..", "..", "work"),
      renderPng: async (pages) => {
        rendered = pages;
        return pages.map(() => Buffer.from("png"));
      }
    });
    expect(jobs[0]!.model).toBe("opus");
    expect(result.slides).toBe(3);
    expect(rendered[1]).toContain('<em class="accent">с источниками</em>');
    const folder = path.join(vault.contentRoot, "..", result.folder);
    expect((await fs.readdir(folder)).sort()).toEqual(["post.md", "slide-01.png", "slide-02.png", "slide-03.png"]);
    const post = await fs.readFile(path.join(folder, "post.md"), "utf8");
    expect(post).toContain("#ai #учёба");
    expect(post).toContain("status: review");

    // What «Поправить» feeds into the next version, and the preview images for Telegram.
    const source = await vault.draftSource(result.folder);
    expect(source).toMatchObject({ title: "5 AI-инструментов", idea: "AI-инструменты для учёбы", channel: "personal-blog" });
    expect(source.style).toBeUndefined();
    expect(source.previous).toContain("2. **Perplexity** Ищет **с источниками**");
    expect(source.previous).toContain("Подпись");
    expect(source.previous).not.toContain("Черновик.");
    expect((await vault.draftImages(result.folder)).map((file) => path.basename(file))).toEqual([
      "slide-01.png",
      "slide-02.png",
      "slide-03.png"
    ]);
    await vault.setDraftStatus(result.folder, "revised");
    expect((await vault.reviewDrafts())[0]!.status).toBe("revised");
    await expect(vault.draftSource("../etc")).rejects.toThrow();
  });

  it("escapes slide text and validates the JSON", async () => {
    const { vault } = await setup();
    const [channel] = await vault.channels();
    const html = renderCarouselHtml(
      { title: "t", slides: [{ kind: "cover", heading: "<script>x</script>", body: "" }], caption: "", hashtags: [] },
      channel!
    );
    expect(html[0]).not.toContain("<script>x");
    expect(() => parseCarousel('{"slides":[{"heading":"one"}]}')).toThrow(/two slides/);
  });
});
