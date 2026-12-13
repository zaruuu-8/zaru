// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { computeMetrics, parseVtt, samplingPlan, transcriptText } from "./styleStudy.js";
import { synthesizeStyleSkill } from "./styleSkills.js";
import { findVideoUrl } from "./contentVault.js";
import { SkillLibrary } from "../skills/skillLibrary.js";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob } from "../engines/types.js";
import type { MediaTools } from "./mediaTools.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("style study measurements", () => {
  it("deduplicates YouTube rolling auto-captions", () => {
    const vtt = `WEBVTT\nKind: captions\n\n00:00:00.000 --> 00:00:02.000\nHow many times\n\n00:00:01.000 --> 00:00:03.000\nHow many times did <c>Scrat</c> die\n\n00:00:03.000 --> 00:00:04.000\nHow many times did Scrat die\n\n00:00:04.000 --> 00:00:06.000\n[Music] in Ice Age?`;
    expect(parseVtt(vtt)).toEqual([
      { start: 0, text: "How many times" },
      { start: 1, text: "did Scrat die" },
      { start: 4, text: "in Ice Age?" }
    ]);
    expect(transcriptText(parseVtt(vtt), 5)).toBe("[0:00] How many times did Scrat die in Ice Age?");
  });

  it("computes pace numbers that describe a style", () => {
    const metrics = computeMetrics({
      duration: 60,
      width: 720,
      height: 1280,
      cuts: [2, 4, 6, 8, 10, 20, 30, 40, 50],
      transcript: [{ start: 0, text: "word ".repeat(200).trim() }]
    });
    expect(metrics).toMatchObject({ format: "short", cuts: 9, cutsPerMinute: 9, wordsPerMinute: 200, medianShotSec: 10 });
    expect(metrics.hookCutsPerMinute).toBe(12); // 6 cuts in the first 30 s
    const plan = samplingPlan(930, "long");
    expect(plan.hook[0]).toBe(0.5);
    expect(plan.body.length).toBeGreaterThan(40);
    expect(findVideoUrl("смотри https://www.youtube.com/watch?v=_JoV2kh-Aww")).toBe("https://www.youtube.com/watch?v=_JoV2kh-Aww");
  });
});

describe("style skills", () => {
  it("builds SKILL.md from references and the library lists it as zaru/<style>", async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-style-")));
    roots.push(root);
    const skills = path.join(root, "Skills");
    await fs.mkdir(path.join(skills, "movie-question-short", "references"), { recursive: true });
    await fs.writeFile(
      path.join(skills, "movie-question-short", "references", "abc.md"),
      "---\ntitle: How many times\nchannel: Max\nmetrics:\n  wordsPerMinute: 200\n---\n# Counting question short\n## Крючок\nQuestion first.\n## Раскадровка\n![[x.jpg]]"
    );
    const jobs: EngineJob[] = [];
    const claude: EngineAdapter = {
      id: "claude",
      label: "fake",
      detect: async () => ({ id: "claude", label: "c", installed: true, signedIn: true, detail: "" }),
      run: async (job) => {
        jobs.push(job);
        return { ok: true, text: "```markdown\n---\nname: wrong-name\ndescription: Counting-question Shorts.\n---\n# Movie Question Short\n```", durationMs: 1 };
      }
    };
    const library = new SkillLibrary(path.join(root, "vendor"), async () => [{ repo: "zaru", dir: skills }]);
    const updated = await synthesizeStyleSkill("movie-question-short", {
      hub: new EngineHub(async () => undefined, [claude], library),
      media: {} as MediaTools,
      skillsRoot: skills,
      workRoot: path.join(root, "work"),
      transcribe: async () => ""
    });
    expect(updated).toBe(true);
    expect(jobs[0]!.model).toBe("opus");
    expect(jobs[0]!.prompt).toContain("Question first.");
    expect(jobs[0]!.prompt).not.toContain("x.jpg");
    const skill = await fs.readFile(path.join(skills, "movie-question-short", "SKILL.md"), "utf8");
    expect(skill.startsWith("---\nname: movie-question-short\n")).toBe(true);
    expect(skill).not.toContain("```");
    expect((await library.list()).map((item) => item.id)).toEqual(["zaru/movie-question-short"]);
  });
});

describe("carousel references", () => {
  it("recognises Instagram image carousels and picks full-size slides", async () => {
    const { fullSizeImage, isImageCarousel, referenceId, describeMetrics } = await import("./styleSkills.js");
    const base = "https://scontent.cdninstagram.com/v/t51/1.jpg?stp=";
    expect(
      fullSizeImage([
        { url: `${base}c0.136.1078.1078a_dst-jpg_e35_s1078x1078_tt6` },
        { url: `${base}dst-jpg_e35_p640x640_sh2.08_tt6` },
        { url: `${base}dst-jpg_e35_tt6&_nc=1` }
      ])
    ).toBe(`${base}dst-jpg_e35_tt6&_nc=1`);
    expect(isImageCarousel({ _type: "playlist", entries: [{ thumbnails: [] }, { formats: [] }] })).toBe(true);
    expect(isImageCarousel({ _type: "playlist", entries: [{ formats: [{}] }] })).toBe(false);
    expect(referenceId("https://www.instagram.com/p/Dfmc3mGIGDz/?img_index=1")).toBe("Dfmc3mGIGDz");
    expect(referenceId("https://www.youtube.com/shorts/ydhA30kpBp8")).toBe("ydhA30kpBp8");
    expect(describeMetrics({ slides: 8, aspect: "1078×1350", wordsPerSlide: 25, maxWordsPerSlide: 40, captionWords: 60 })).toBe(
      "8 слайдов 1078×1350, ~25 слов на слайд, подпись 60 слов"
    );
  });
});
