// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob, EngineResult } from "../engines/types.js";
import { MAP_FILE, ProjectArchive } from "./projectArchive.js";
import { parseProjectCommand } from "./projectCommands.js";
import { folderDigest } from "./projectScan.js";
import { connectFolder, projectBrief, projectContext, refreshProject } from "./projectService.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-proj-")));
  roots.push(root);
  return root;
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

const NOW = new Date(2026, 11, 9, 12, 0);

describe("parseProjectCommand", () => {
  it("reads connect, add, list, about, status, area, refresh, link and notes", () => {
    expect(parseProjectCommand("подключи папку ~/Documents/ChatGPT/Study Bot как проект Учебный бот, сфера учёба")).toEqual({
      kind: "connect",
      folder: "~/Documents/ChatGPT/Study Bot",
      name: "Учебный бот",
      area: "study"
    });
    expect(parseProjectCommand("Зару, изучи папку /Users/me/work/crm")).toEqual({ kind: "connect", folder: "/Users/me/work/crm" });
    expect(parseProjectCommand("добавь проект Кофейня (сайд-хасл)")).toEqual({ kind: "add", name: "Кофейня", area: "side" });
    expect(parseProjectCommand("мои проекты")).toEqual({ kind: "list" });
    expect(parseProjectCommand("Какие у меня есть проекты?")).toEqual({ kind: "list" });
    expect(parseProjectCommand("над чем я сейчас работаю")).toEqual({ kind: "list" });
    expect(parseProjectCommand("какие проекты лучше делать для портфолио?")).toBeUndefined();
    expect(parseProjectCommand("что по проекту Zaru?")).toEqual({ kind: "about", name: "Zaru" });
    // The «Сегодня» button adds a second question: that goes to the chat (with the card as context).
    expect(parseProjectCommand("Что по проекту Portfolio build (AI/software для заявок)? Что сделать дальше?")).toBeUndefined();
    expect(parseProjectCommand("Что по проекту Portfolio build (AI/software для заявок)?")).toEqual({ kind: "about", name: "Portfolio build (AI/software для заявок)" });
    expect(parseProjectCommand("проект Кофейня на паузу")).toEqual({ kind: "status", name: "Кофейня", status: "paused" });
    expect(parseProjectCommand("проект Курсовая готов")).toEqual({ kind: "status", name: "Курсовая", status: "done" });
    expect(parseProjectCommand("проект Кофейня это сайд-хасл")).toEqual({ kind: "area", name: "Кофейня", area: "side" });
    expect(parseProjectCommand("обнови проекты")).toEqual({ kind: "refresh" });
    expect(parseProjectCommand("обнови проект Zaru")).toEqual({ kind: "refresh", name: "Zaru" });
    expect(parseProjectCommand("добавь в проект Кофейня ссылку https://chatgpt.com/g/abc")).toEqual({
      kind: "link",
      name: "Кофейня",
      link: "https://chatgpt.com/g/abc"
    });
    expect(parseProjectCommand("запомни по проекту Кофейня: аренда 80к")).toEqual({ kind: "note", text: "по проекту Кофейня: аренда 80к" });
    expect(parseProjectCommand("привет, как дела")).toBeUndefined();
  });
});

describe("ProjectArchive", () => {
  it("keeps cards, a map by area, notes, statuses and the archive", async () => {
    const managed = path.join(await tempDir(), "Vault", "Zaru AI");
    const archive = new ProjectArchive(managed);
    const cafe = await archive.save(
      { name: "Кофейня", area: "side", status: "active", summary: "Кофейня у универа, ищем помещение", aliases: ["кофе"], folders: [], links: [], tags: [] },
      { Суть: "Маленькая кофейня." },
      NOW
    );
    await archive.save(
      { name: "Курсовая", area: "study", status: "active", summary: "Курсовая по сетям", aliases: [], folders: [], links: [], tags: [] },
      {},
      NOW
    );
    const map = await fs.readFile(path.join(managed, "Projects", MAP_FILE), "utf8");
    expect(map).toContain("## Учёба\n\n- [[Курсовая|Курсовая]] — Курсовая по сетям · в работе · 2026-12-09");
    expect(map).toContain("## Сайд-хасл");
    expect(map.indexOf("## Учёба")).toBeLessThan(map.indexOf("## Сайд-хасл"));

    expect((await archive.find("КОФЕ"))?.slug).toBe(cafe.slug);
    expect((await archive.mentioned("сколько стоит аренда для кофейни?")).map((card) => card.name)).toEqual(["Кофейня"]);
    expect(await archive.mentioned("купить кофемашину")).toEqual([]);
    await archive.save({ name: "Portfolio build (AI/software для заявок)", area: "side", status: "active", summary: "s", aliases: [], folders: [], links: [], tags: [] });
    expect((await archive.mentioned("Что по проекту Portfolio build (AI/software для заявок)? Что сделать дальше?")).map((card) => card.name)).toEqual(["Portfolio build (AI/software для заявок)"]);
    expect((await archive.find("Portfolio build (AI/software для заявок)"))?.name).toBe("Portfolio build (AI/software для заявок)");

    await archive.addLine(cafe.slug, "Заметки", "аренда 80к", NOW);
    await archive.addLine(cafe.slug, "Заметки", "смотрели помещение на Ленина", new Date(2026, 11, 10));
    const read = await archive.read(cafe.slug);
    expect(read!.sections.get("Заметки")).toBe("- 2026-12-10: смотрели помещение на Ленина\n- 2026-12-09: аренда 80к");
    expect(read!.sections.get("Суть")).toBe("Маленькая кофейня.");

    await archive.setStatus(cafe.slug, "done", NOW);
    const moved = (await archive.list()).find((card) => card.slug === cafe.slug)!;
    expect(moved.archived).toBe(true);
    expect(archive.relPath(moved)).toBe("Zaru AI/Projects/Archive/Кофейня.md");
    expect(await fs.readFile(path.join(managed, "Projects", MAP_FILE), "utf8")).toContain("## Архив");
    // The note survived the move.
    expect((await archive.read(cafe.slug))!.sections.get("Заметки")).toContain("аренда 80к");
  });
});

describe("connecting a folder", () => {
  it("digests the folder locally (no secrets, no code), asks once and files the card; night refresh sees only changes", async () => {
    const base = await tempDir();
    const folder = path.join(base, "study-bot");
    await fs.mkdir(path.join(folder, "src"), { recursive: true });
    await fs.mkdir(path.join(folder, "node_modules", "left-pad"), { recursive: true });
    await fs.writeFile(path.join(folder, "README.md"), "# Study Bot\nTelegram-бот, который делает карточки для учёбы.\n");
    await fs.writeFile(path.join(folder, "package.json"), JSON.stringify({ name: "study-bot", description: "flashcards bot", scripts: { start: "node ." } }));
    await fs.writeFile(path.join(folder, ".env"), "TOKEN=secret-value");
    await fs.writeFile(path.join(folder, "src", "index.ts"), "const secretLogic = 42;");
    execFileSync("git", ["init", "-q"], { cwd: folder });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "README.md", "package.json", "src"], { cwd: folder });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "first version"], { cwd: folder });

    const digest = await folderDigest(folder);
    expect(digest.text).toContain("Telegram-бот, который делает карточки");
    expect(digest.text).toContain("first version");
    expect(digest.text).toContain("index.ts");
    expect(digest.text).not.toContain("secret-value");
    expect(digest.text).not.toContain("secretLogic");
    expect(digest.text).not.toContain("left-pad");

    const { hub, jobs } = fakeHub((job) =>
      job.prompt.includes("Изменения:")
        ? JSON.stringify({ whatsNew: "Добавлен экспорт в Anki.", state: "Бот работает, есть экспорт.", nextSteps: ["Выложить на сервер"], summary: null })
        : JSON.stringify({
            name: "Study Bot",
            area: "study",
            status: "active",
            summary: "Telegram-бот для карточек, первая версия",
            aliases: ["бот для учёбы"],
            tags: ["telegram", "учёба"],
            essence: "Бот делает карточки.",
            state: "Первая версия.",
            nextSteps: ["Экспорт в Anki"],
            decisions: ["Node.js"]
          })
    );
    const archive = new ProjectArchive(path.join(base, "Vault", "Zaru AI"));
    const deps = { archive, hub, workRoot: path.join(base, "work"), now: () => NOW };
    const { card, created } = await connectFolder(folder, deps, { name: "Учебный бот" });
    expect(created).toBe(true);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.access).toBe("none");
    expect(jobs[0]!.cwd).not.toBe(folder);
    expect(card).toMatchObject({ name: "Учебный бот", area: "study", aliases: ["бот для учёбы", "Study Bot"] });
    const brief = await projectBrief(archive, card);
    expect(brief).toContain("Учебный бот — Учёба, в работе.");
    expect(brief).toContain("- [ ] Экспорт в Anki");
    expect(await projectContext(archive, card)).toContain("Решения: - Node.js");

    // Nothing changed: no model call.
    expect(await refreshProject((await archive.list())[0]!, deps)).toBeUndefined();
    expect(jobs).toHaveLength(1);

    await fs.writeFile(path.join(folder, "src", "anki.ts"), "export {}");
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "add", "src"], { cwd: folder });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "anki export"], { cwd: folder });
    expect(await refreshProject((await archive.list())[0]!, deps)).toBe("Добавлен экспорт в Anki.");
    expect(jobs[1]!.prompt).toContain("anki export");
    const after = await archive.read(card.slug);
    expect(after!.sections.get("Состояние")).toBe("Бот работает, есть экспорт.");
    expect(after!.sections.get("Что нового")).toMatch(/^- 2026-12-09: Добавлен экспорт в Anki\./);

    // The same folder again refreshes the card instead of making a second one.
    const again = await connectFolder(folder, deps);
    expect(again.created).toBe(false);
    expect(await archive.list()).toHaveLength(1);
  });
});
