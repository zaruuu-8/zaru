// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentVault } from "./contentVault.js";
import { createStyledCarousel } from "./styledCarousel.js";
import { searchPhotos } from "./openverse.js";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob } from "../engines/types.js";
import type { MediaTools } from "./mediaTools.js";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

const photo = (id: string, width: number, height: number, license = "by") => ({
  id,
  title: `t-${id}`,
  creator: `author-${id}`,
  license,
  license_version: "2.0",
  width,
  height,
  url: `https://img.test/${id}.jpg`,
  thumbnail: `https://img.test/${id}-thumb.jpg`,
  foreign_landing_url: `https://flickr.test/${id}`,
  attribution: `"t-${id}" by author-${id} is licensed under CC BY 2.0.`
});

function stubFetch() {
  const jpeg = Buffer.alloc(6_000, 1);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("https://api.openverse.org")) {
        return Response.json({ results: [photo("tall", 1200, 1600), photo("small", 500, 400), photo("cover", 800, 700)] });
      }
      return new Response(jpeg, { status: 200 });
    })
  );
}

describe("openverse search", () => {
  it("only keeps adaptable licences and photos big enough for the slot", async () => {
    stubFetch();
    const found = await searchPhotos("student reading cafe window", { limit: 5 });
    expect(found.map((item) => item.id)).toEqual(["tall"]);
    const url = String(vi.mocked(fetch).mock.calls[0]![0]);
    expect(url).toContain("license=cc0%2Cpdm%2Cby%2Cby-sa");
    expect(found[0]!.attribution).toContain("CC BY 2.0");
  });
});

describe("styled carousel", () => {
  it("writes copy from the style skill, picks photos, fills gaps with generated images and credits both", async () => {
    stubFetch();
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-styled-")));
    roots.push(root);
    const vault = new ContentVault(path.join(root, "vault"));
    await vault.ensureSetup();
    const jobs: EngineJob[] = [];
    const claude: EngineAdapter = {
      id: "claude",
      label: "fake",
      detect: async () => ({ id: "claude", label: "c", installed: true, signedIn: true, detail: "" }),
      run: async (job) => {
        jobs.push(job);
        if (job.prompt.includes("Make a NEW Instagram carousel")) {
          return {
            ok: true,
            durationMs: 1,
            text: JSON.stringify({
              title: "найди себя до вуза",
              slides: [
                { role: "tip", copy: { headline: "Сначала passion" }, photoQueries: ["student reading cafe"] },
                { role: "cta", copy: { headline: "подписывайся :)" }, photoQueries: ["train window europe"] }
              ],
              caption: "Подпись",
              hashtags: ["студенты"]
            })
          };
        }
        if (job.prompt.includes("Pick photos")) {
          return { ok: true, durationMs: 1, text: '{"1": {"ids": ["tall.jpg"]}, "2": {"generate": ["train window, golden hour"]}}' };
        }
        return {
          ok: true,
          durationMs: 1,
          text: JSON.stringify({ slides: ['<div style="background:url({{photo:1-1}})">a</div>', "<div>{{photo:2-1}}</div>"] })
        };
      }
    };
    const codex: EngineAdapter = {
      id: "codex",
      label: "fake",
      detect: async () => ({ id: "codex", label: "x", installed: true, signedIn: true, detail: "" }),
      run: async (job) => {
        jobs.push(job);
        await fs.mkdir(job.cwd, { recursive: true });
        await fs.copyFile("/System/Library/CoreServices/DefaultDesktop.heic", path.join(job.cwd, "img.png")).catch(
          async () => fs.writeFile(path.join(job.cwd, "img.png"), Buffer.alloc(6_000, 2))
        );
        return { ok: true, durationMs: 1, text: "saved img.png" };
      }
    };
    let rendered: string[] = [];
    const result = await createStyledCarousel(
      "как найти себя до университета",
      "carousel-edu-blog-alt",
      {
        vault,
        hub: new EngineHub(async () => undefined, [claude, codex]),
        media: {} as MediaTools,
        transcribe: async () => "",
        workRoot: path.join(root, "work"),
        renderPng: async (pages) => {
          rendered = pages;
          return pages.map(() => Buffer.from("png"));
        },
        sheet: async (out) => {
          await fs.writeFile(out, "sheet");
          return out;
        }
      },
      "personal-blog"
    );
    expect(result.slides).toBe(2);
    expect(result.photos.map((item) => item.id)).toEqual(["tall"]);
    expect(result.generated).toBe(1);
    expect(jobs[0]!.prompt).toContain("Style skill: carousel-edu-blog-alt");
    expect(jobs.find((job) => job.image)?.prompt).toContain("train window, golden hour");
    expect(rendered[0]).toContain("data:image/jpeg;base64,");
    expect(rendered.join("")).not.toContain("{{photo:");
    const saved = await fs.readdir(path.join(root, "work", "styled", "как-найти-себя-до-университета", "slides"));
    expect(saved).toEqual(["slide-01.html", "slide-02.html"]);
    const post = await fs.readFile(path.join(root, "vault", result.folder, "post.md"), "utf8");
    expect(post).toContain("Фото: author-tall (BY) via Openverse");
    expect(post).toContain("ИИ-изображение");
    // The copy is kept on disk: a retry does not ask the model again.
    const planCalls = jobs.filter((job) => job.prompt.includes("Make a NEW Instagram carousel")).length;
    expect(planCalls).toBe(1);

    // A re-render reuses the photos (photos.json): no search, no pick, no image generation.
    const before = jobs.length;
    vi.mocked(fetch).mockClear();
    const again = await createStyledCarousel(
      "как найти себя до университета",
      "carousel-edu-blog-alt",
      {
        vault,
        hub: new EngineHub(async () => undefined, [claude, codex]),
        media: {} as MediaTools,
        transcribe: async () => "",
        workRoot: path.join(root, "work"),
        renderPng: async (pages) => pages.map(() => Buffer.from("png")),
        sheet: async () => {
          throw new Error("no contact sheets on a re-render");
        }
      },
      "personal-blog"
    );
    expect(again.generated).toBe(1);
    expect(again.photos.map((item) => item.id)).toEqual(["tall"]);
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
    expect(jobs.slice(before).map((job) => (job.prompt.includes("Lay out") ? "layout" : "other"))).toEqual(["layout"]);
  });
});
