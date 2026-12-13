// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob, EngineResult } from "../engines/types.js";
import { dayKey } from "../jarvis/jarvisVault.js";
import { ProjectArchive } from "../projects/projectArchive.js";
import { alreadyImported, findExport, importChatgptExport, parseConversations } from "./chatgptImport.js";
import { importChatgptMemory, parseSaveCommand, saveText } from "./saveText.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-imp-")));
  roots.push(root);
  return root;
}

function fakeHub(reply: (job: EngineJob) => string) {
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

const NOW = new Date(2026, 11, 9, 12);
const sec = (date: Date) => date.getTime() / 1000;

function conversation(id: string, title: string, updated: Date, turns: Array<[string, string]>, extra: Record<string, unknown> = {}) {
  const mapping: Record<string, unknown> = { root: { parent: null, message: null } };
  let parent = "root";
  turns.forEach(([role, text], i) => {
    const node = `${id}-${i}`;
    mapping[node] = {
      parent,
      message: { author: { role }, content: { content_type: "text", parts: [text] }, create_time: sec(updated), recipient: "all" }
    };
    parent = node;
  });
  // A hidden system message and a tool call that must not show up.
  mapping[`${id}-tool`] = {
    parent,
    message: { author: { role: "assistant" }, content: { content_type: "code", text: "search()" }, recipient: "browser" }
  };
  return { id, title, create_time: sec(updated) - 3600, update_time: sec(updated), current_node: parent, mapping, ...extra };
}

async function makeExport(dir: string, conversations: unknown[], name = "abc-2026-12-09.zip"): Promise<string> {
  const work = path.join(dir, "export");
  await fs.mkdir(work, { recursive: true });
  await fs.writeFile(path.join(work, "conversations.json"), JSON.stringify(conversations));
  await fs.writeFile(path.join(work, "chat.html"), "<html></html>");
  const zip = path.join(dir, name);
  await fs.rm(zip, { force: true });
  execFileSync("zip", ["-qr", zip, "conversations.json", "chat.html"], { cwd: work });
  return zip;
}

describe("ChatGPT export", () => {
  it("parses the visible thread, user and assistant text only", () => {
    const [thread] = parseConversations(
      JSON.stringify([conversation("c1", "План курсовой", NOW, [["user", "Помоги с курсовой"], ["assistant", "Давай план"]])])
    );
    expect(thread!.messages).toEqual([
      { role: "user", text: "Помоги с курсовой", at: NOW.getTime() },
      { role: "assistant", text: "Давай план", at: NOW.getTime() }
    ]);
  });

  it("reads the ChatGPT Project id from older (gizmo_id) and newer (conversation_template_id) exports", () => {
    const threads = parseConversations(
      JSON.stringify([
        conversation("p1", "Old", NOW, [["user", "a"]], { gizmo_id: "g-p-old" }),
        conversation("p2", "New", NOW, [["user", "b"]], { conversation_template_id: "g-p-new" }),
        conversation("p3", "Loose", NOW, [["user", "c"]], { conversation_template_id: null })
      ])
    );
    expect(threads.map((thread) => thread.gizmoId)).toEqual(["g-p-old", "g-p-new", undefined]);
  });

  it("never cuts a note name in the middle of an emoji", async () => {
    const base = await tempDir();
    const managedRoot = path.join(base, "Vault", "Zaru AI");
    const title = `${"а".repeat(69)}😀 хвост`;
    const zip = await makeExport(base, [
      conversation("e1", title, NOW, [["user", "x"], ["assistant", "y"]]),
      conversation("e2", "Перевод \u{5FFFF}\u{4E7C6}", NOW, [["user", "x"], ["assistant", "y"]])
    ]);
    const { hub } = fakeHub(() => "{}");
    await importChatgptExport(zip, { hub, archive: new ProjectArchive(managedRoot), managedRoot, stateRoot: path.join(base, "state"), scratch: path.join(base, "s"), now: () => NOW });
    const year = await fs.readdir(path.join(managedRoot, "ChatGPT", String(NOW.getFullYear())));
    expect(year.sort()).toEqual([`${dayKey(NOW)} ${"а".repeat(69)}😀.md`, `${dayKey(NOW)} Перевод.md`].sort());
  });

  it("imports every chat as a note, summarises recent ones into projects, and only adds changes next time", async () => {
    const base = await tempDir();
    const managedRoot = path.join(base, "Vault", "Zaru AI");
    const archive = new ProjectArchive(managedRoot);
    await archive.save({ name: "Курсовая", area: "study", status: "active", summary: "", aliases: [], folders: [], links: [], tags: [] });
    const old = new Date(2025, 2, 1, 15);
    const fresh = new Date(2026, 11, 8, 15);
    const chats = [
      conversation("old1", "Рецепт борща", old, [["user", "Как варить борщ?"], ["assistant", "Свёкла..."]]),
      conversation("new1", "Тема курсовой", fresh, [["user", "Выбрал тему курсовой: сети 5G, сдать до 20 декабря"], ["assistant", "Хорошая тема"]], { gizmo_id: "g-p-123" }),
      conversation("new2", "Идея", fresh, [["user", "Хочу сделать бота для заметок, пароль от сервера hunter2"], ["assistant", "Ок"]])
    ];
    const zip = await makeExport(base, chats);
    const { hub, jobs } = fakeHub(() =>
      JSON.stringify({
        chats: [
          { i: 1, summary: "Выбрана тема курсовой", project: "Курсовая", items: [{ text: "Тема курсовой — сети 5G, сдать до 20 декабря", kind: "decision" }] },
          { i: 2, summary: "Идея бота для заметок", project: null, items: [{ text: "Хочет сделать бота для заметок", kind: "idea" }] }
        ]
      })
    );
    const deps = { hub, archive, managedRoot, stateRoot: path.join(base, "state"), scratch: path.join(base, "scratch"), now: () => NOW };
    const result = await importChatgptExport(zip, deps);
    expect(result).toMatchObject({ total: 3, added: 3, updated: 0, summarized: 2, projectLines: 1 });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.prompt).toContain("Выбрал тему курсовой");
    expect(jobs[0]!.prompt).not.toContain("борщ");
    expect(jobs[0]!.prompt).not.toContain("hunter2");

    const note = await fs.readFile(path.join(managedRoot, "ChatGPT", "2026", "2026-12-08 Тема курсовой.md"), "utf8");
    expect(note).toContain('summary: "Выбрана тема курсовой"');
    expect(note).toContain('project: "[[Курсовая]]"');
    expect(note).toContain("## Главное\n\n- Тема курсовой — сети 5G");
    expect(note).not.toContain("search()");
    expect(await fs.readFile(path.join(managedRoot, "ChatGPT", "2025", "2025-03-01 Рецепт борща.md"), "utf8")).toContain("Как варить борщ?");
    const card = await archive.read((await archive.find("Курсовая"))!.slug);
    expect(card!.sections.get("Решения")).toContain("Тема курсовой — сети 5G, сдать до 20 декабря ([[ChatGPT/2026/2026-12-08 Тема курсовой|Тема курсовой]])");
    expect(await fs.readFile(path.join(managedRoot, "Автопамять", "2026-12-09.md"), "utf8")).toContain("Хочет сделать бота для заметок");
    const map = await fs.readFile(path.join(managedRoot, "ChatGPT", "_Чаты ChatGPT.md"), "utf8");
    expect(map.indexOf("## 2026-12")).toBeLessThan(map.indexOf("## 2025-03"));
    expect(map).toContain("— Выбрана тема курсовой · [[Курсовая]]");
    expect(await alreadyImported(zip, deps.stateRoot)).toBe(true);
    expect(await findExport(base)).toBe(zip);

    // Next week's export: one chat continued, nothing else changed.
    chats[1] = conversation("new1", "Тема курсовой", new Date(2026, 11, 9, 10), [["user", "Выбрал тему курсовой"], ["assistant", "Ок"], ["user", "Научрук одобрил"]], { gizmo_id: "g-p-123" });
    const again = await importChatgptExport(await makeExport(base, chats, "abc-2026-12-16.zip"), deps);
    expect(again).toMatchObject({ added: 0, updated: 1 });
    expect(jobs).toHaveLength(2);
    expect(jobs[1]!.prompt).toContain("Научрук одобрил");
    expect(jobs[1]!.prompt).not.toContain("бота для заметок");
  });
});

describe("saving texts", () => {
  it("parses save and ChatGPT memory commands", () => {
    const long = "Итог разговора. ".repeat(30);
    expect(parseSaveCommand(`сохрани:\n${long}`)).toEqual({ kind: "save", text: long.trim() });
    expect(parseSaveCommand(`сохрани по проекту Курсовая: ${long}`)).toEqual({ kind: "save", text: long.trim(), project: "Курсовая" });
    expect(parseSaveCommand("сохрани (переслано):\nкороткое")).toEqual({ kind: "save", text: "короткое", forwarded: true });
    // Short notes stay with the project command.
    expect(parseSaveCommand("запомни по проекту Кофейня: аренда 80к")).toBeUndefined();
    expect(parseSaveCommand("это моя память из ChatGPT:\n- Живёт в Алматы\n- Учится на IT")).toEqual({
      kind: "chatgptMemory",
      text: "- Живёт в Алматы\n- Учится на IT"
    });
  });

  it("files a text into Входящие and links it from the project", async () => {
    const base = await tempDir();
    const managedRoot = path.join(base, "Vault", "Zaru AI");
    const archive = new ProjectArchive(managedRoot);
    await archive.save({ name: "Курсовая", area: "study", status: "active", summary: "", aliases: [], folders: [], links: [], tags: [] });
    const { hub } = fakeHub((job) =>
      job.prompt.includes("сохранённая память ChatGPT")
        ? JSON.stringify({
            facts: [
              { text: "Живёт в Алматы", area: "personal", project: null, kind: "fact" },
              { text: "Пишет курсовую про 5G", area: "study", project: "Курсовая", kind: "fact" }
            ]
          })
        : JSON.stringify({ title: "План курсовой", summary: "Структура из 4 глав", area: "study", project: "Курсовая", tags: ["план"], points: ["4 главы"] })
    );
    const deps = { hub, archive, managedRoot, scratch: path.join(base, "scratch"), now: () => NOW };
    const saved = await saveText({ text: "Глава 1... Глава 4", forwarded: true }, deps);
    expect(saved).toMatchObject({ rel: "Zaru AI/Входящие/2026-12-09 План курсовой.md", project: "Курсовая", area: "study" });
    const note = await fs.readFile(path.join(base, "Vault", saved.rel), "utf8");
    expect(note).toContain("source: telegram-forward");
    expect(note).toContain("## Главное\n\n- 4 главы");
    expect((await archive.read((await archive.find("Курсовая"))!.slug))!.sections.get("Заметки")).toContain(
      "Структура из 4 глав ([[Zaru AI/Входящие/2026-12-09 План курсовой|План курсовой]])"
    );

    const memory = await importChatgptMemory("- Живёт в Алматы\n- Пишет курсовую про 5G", deps);
    expect(memory).toMatchObject({ facts: 2, projectLines: 1 });
    const profile = await fs.readFile(path.join(managedRoot, "Обо мне", "Память из ChatGPT.md"), "utf8");
    expect(profile).toContain("## Учёба\n\n- Пишет курсовую про 5G ([[Курсовая]])");
    expect(profile).toContain("## Обо мне\n\n- Живёт в Алматы");
  });
});
