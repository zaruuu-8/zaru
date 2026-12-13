import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { extractDeadlines } from "../jarvis/deadlineRadar.js";
import { ApplicationBook, UNKNOWN_TITLE, candidatesFromScans, careerBriefText, careerDigest, cvHtml, parseApplyCommand, dayWords, parsePackage, parseResearch, prepareApplication } from "./applications.js";

const dirs: string[] = [];
async function managedRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-career-"));
  dirs.push(root);
  const managed = path.join(root, "Zaru AI");
  await fs.mkdir(path.join(managed, "Обо мне", "CV"), { recursive: true });
  await fs.mkdir(path.join(managed, "Карьера", "Сканы"), { recursive: true });
  await fs.writeFile(path.join(managed, "Обо мне", "CV.md"), "---\ntype: cv\n---\n# CV\nZaru AI — Electron. GPA 4.8/5.", "utf8");
  await fs.writeFile(path.join(managed, "Обо мне", "CV", "Ali_Zaruov_AI_Software_Product_CV.pdf"), "pdf", "utf8");
  return managed;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

const scan = `---
new: 2
---
# Скан

## Итог
Два.

## Новое — AI-работа

### Student Software Engineer — Orbitask
- Ссылка: https://orbitask.dev/careers (пост: https://news.ycombinator.com/x)
- Подать до: не указан
- Почему подходит: стек как у Zaru AI.

## Новое — Research и программы

### Summer Research Program — Northlake Institute of Science
- Ссылка: https://info.weizmann.ac.il/kgsp/
- Подать до: 20 января 2027

## Перепроверка трекеров
### Не находка — Никто
`;

const pkg = `=== БАЗА ===
Ali_Zaruov_AI_Software_Product_CV.pdf
=== CV ===
\`\`\`markdown
# Ali Zaruov
Budapest, Hungary · mail@example.com

## Projects
- **Zaru AI** — local AI companion (Electron, TypeScript)
\`\`\`
=== ПИСЬМО ===
Dear team,
I build agents.
=== КОРОТКОЕ ===
Subject: Student Software Engineer — Ali Zaruov
=== АНКЕТА ===
- Why us — open source.
=== ПРИЛОЖИТЬ ===
- CV.pdf
=== ЧЕК-ЛИСТ ===
1. Проверить CV и письмо
- [ ] Добавить ссылку на GitHub
=== КОНЕЦ ===`;

describe("applications", () => {
  it("creates a folder with a note, lists it and keeps ids inside the folder", async () => {
    const book = new ApplicationBook(await managedRoot());
    const now = new Date(2026, 11, 13, 10);
    const id = await book.create({ title: "AI Intern", org: "Helix / Labs", track: "work", url: "https://x.dev/job", notes: "Описание" }, now);
    expect(id).toBe("AI Intern — Helix Labs");
    expect(await book.create({ title: "AI Intern", org: "Helix / Labs", track: "work" }, now)).toBe("AI Intern — Helix Labs (2)");
    const [view] = await book.list();
    expect(view).toMatchObject({ title: "AI Intern", org: "Helix / Labs", status: "found", url: "https://x.dev/job", updated: "2026-12-13" });
    expect(view!.tasks).toEqual([{ text: "Подготовить отклик (кнопка в Zaru → Карьера)", done: false }]);
    expect((await book.detail(id)).notes).toBe("Описание");
    await expect(book.detail("../Обо мне")).rejects.toThrow("Такого отклика нет");
  });

  it("toggles and adds tasks; «sent» ticks the send step and adds a follow-up the radar can read", async () => {
    const book = new ApplicationBook(await managedRoot());
    const now = new Date(2026, 11, 13, 10);
    const id = await book.create({ title: "Role", org: "Org", track: "work" }, now);
    await book.addTask(id, "Отправить письмо", now);
    await book.addTask(id, "Подать до 20 января 2027", now);
    await book.toggleTask(id, 0, now);
    let view = await book.view(id);
    expect(view.tasks.map((task) => task.done)).toEqual([true, false, false]);
    await book.setStatus(id, "sent", now);
    view = await book.view(id);
    expect(view.status).toBe("sent");
    expect(view.tasks).toEqual([
      { text: "Подготовить отклик (кнопка в Zaru → Карьера)", done: true },
      { text: "Отправить письмо", done: true },
      { text: "Подать до 20 января 2027", done: true },
      { text: "Follow-up, если нет ответа: написать до 20 декабря 2026", done: false }
    ]);
    const note = await fs.readFile(book.absolute(id), "utf8");
    expect(extractDeadlines(note, now).map((item) => item.due)).toEqual(["2026-12-20"]);
    expect((await book.detail(id)).notes).toBe("- 2026-12-13: отправлено");
  });

  it("offers scan finds that have no application yet", async () => {
    const managed = await managedRoot();
    await fs.writeFile(path.join(managed, "Карьера", "Сканы", "2026-12-13.md"), scan, "utf8");
    const all = await candidatesFromScans(managed, []);
    expect(all.map((item) => [item.title, item.org, item.track, item.url, item.deadline])).toEqual([
      ["Student Software Engineer", "Orbitask", "work", "https://orbitask.dev/careers", "не указан"],
      ["Summer Research Program", "Northlake Institute of Science", "research", "https://info.weizmann.ac.il/kgsp/", "20 января 2027"]
    ]);
    expect(all[0]!.why).toBe("стек как у Zaru AI.");
    const rest = await candidatesFromScans(managed, [{ title: "Student Software Engineer", org: "Orbitask" }]);
    expect(rest.map((item) => item.org)).toEqual(["Northlake Institute of Science"]);
  });

  it("parses the research deadline and the package blocks", () => {
    expect(parseResearch("### Кратко\nХорошо.\nСРОК: 2027-01-20")).toEqual({ research: "### Кратко\nХорошо.", deadline: "2027-01-20" });
    expect(parseResearch("### Кратко\nСРОК: нет")).toEqual({ research: "### Кратко" });
    const parts = parsePackage(pkg);
    expect(parts.base).toBe("Ali_Zaruov_AI_Software_Product_CV.pdf");
    expect(parts.cv.startsWith("# Ali Zaruov")).toBe(true);
    expect(parts.letter).toBe("Dear team,\nI build agents.");
    expect(parts.checklist).toEqual(["Проверить CV и письмо", "Добавить ссылку на GitHub"]);
    expect(() => parsePackage("=== ПИСЬМО ===\nhi")).toThrow("CV");
    expect(dayWords("2027-01-05")).toBe("5 января 2027");
    const html = cvHtml("# Ali <Z>\n\n## Projects\n- **Zaru** — [demo](https://x.dev)");
    expect(html).toContain("<h1>Ali &lt;Z&gt;</h1>");
    expect(html).toContain('<li><strong>Zaru</strong> — <a href="https://x.dev">demo</a>\n</li></ul>');
  });

  it("prepares: research, CV (md + pdf), letters, checklist with the deadline, status ready", async () => {
    const managed = await managedRoot();
    const book = new ApplicationBook(managed);
    const now = new Date(2026, 11, 13, 10);
    const id = await book.create({ title: "Student Software Engineer", org: "Orbitask", track: "work" }, now);
    const jobs: Array<{ web: boolean; prompt: string }> = [];
    const result = await prepareApplication({
      book,
      id,
      now,
      workDir: path.join(managed, "..", "work"),
      renderPdf: async (html) => Buffer.from(html.slice(0, 20)),
      run: async (job) => {
        jobs.push(job);
        return job.web ? { ok: true, text: "### Кратко — Подаваться.\nOpen-source агенты.\n\n### Что ищут\n- TypeScript\nСРОК: 2027-01-20" } : { ok: true, text: pkg };
      }
    });
    expect(result).toEqual({ deadline: "2027-01-20", pdf: true });
    expect(jobs.map((job) => job.web)).toEqual([true, false]);
    expect(jobs[1]!.prompt).toContain("GPA 4.8/5");
    expect(jobs[1]!.prompt).toContain("- Ali_Zaruov_AI_Software_Product_CV.pdf");
    const detail = await book.detail(id);
    expect(detail.status).toBe("ready");
    expect(detail.deadline).toBe("2027-01-20");
    expect(detail.baseCv).toBe("Ali_Zaruov_AI_Software_Product_CV.pdf");
    expect(detail.summary).toBe("Подаваться. Open-source агенты.");
    expect(detail.research).toContain("### Что ищут");
    expect(detail.cv).toContain("**Zaru AI**");
    expect(detail.message).toBe("Subject: Student Software Engineer — Ali Zaruov");
    expect(detail.files.map((file) => file.name)).toEqual(["CV.md", "CV.pdf", "Отклик.md", "Письмо.md"]);
    expect(detail.tasks.map((task) => task.text)).toEqual([
      "Проверить CV и письмо",
      "Добавить ссылку на GitHub",
      "Подать до 20 января 2027",
      "Отправить (сам) и отметить «Отправлено» в Zaru"
    ]);
    const note = await fs.readFile(book.absolute(id), "utf8");
    expect(extractDeadlines(note, now).map((item) => item.due)).toEqual(["2027-01-20"]);
  });

  it("keeps the application when the model fails, without a fake CV", async () => {
    const managed = await managedRoot();
    const book = new ApplicationBook(managed);
    const id = await book.create({ title: "Role", org: "Org", track: "research" });
    await expect(
      prepareApplication({ book, id, now: new Date(), workDir: path.join(managed, "..", "w"), run: async () => ({ ok: false, text: "", error: "limit" }) })
    ).rejects.toThrow("limit");
    expect((await book.detail(id)).cv).toBe("");
  });

  it("digests what needs the user today and says it in the morning brief", () => {
    const now = new Date(2026, 11, 13, 9);
    const base = { track: "work" as const, updated: "2026-12-13", preparing: false, files: [], tasks: [] };
    const digest = careerDigest(
      [
        { ...base, id: "a", title: "Intern", org: "Acme", status: "ready", deadline: "2026-12-15" },
        { ...base, id: "b", title: "Engineer", org: "Orbitask", status: "ready" },
        { ...base, id: "c", title: "Far", org: "X", status: "found", deadline: "2027-03-01" },
        { ...base, id: "d", title: "Sent", org: "Y", status: "sent", deadline: "2026-12-14" },
        { ...base, id: "e", title: "Helix", org: "Helix", status: "sent", tasks: [{ text: "Follow-up, если нет ответа: написать до 14 декабря 2026", done: false }] },
        { ...base, id: "f", title: "Later", org: "Z", status: "sent", tasks: [{ text: "Follow-up, если нет ответа: написать до 30 декабря 2026", done: false }] },
        { ...base, id: "g", title: "Prep", org: "W", status: "preparing", preparing: true }
      ],
      2,
      now
    );
    expect(digest.due).toEqual([{ id: "a", title: "Intern", org: "Acme", deadline: "2026-12-15", days: 2 }]);
    expect(digest.ready.map((item) => item.id)).toEqual(["a", "b"]);
    expect(digest.followUps).toEqual([{ id: "e", title: "Helix", org: "Helix", days: 1 }]);
    expect(digest.preparing).toBe(1);
    expect(careerBriefText(digest)).toBe(
      "**Карьера**\n- Срок подачи через 2 дн.: Intern — Acme\n- Готово к отправке: Engineer — Orbitask\n- Follow-up завтра: Helix — Helix"
    );
    expect(careerBriefText(careerDigest([], 3, now))).toBe("**Карьера**\n- Новых находок из скана: 3 — Zaru → Карьера");
    expect(careerBriefText(careerDigest([], 0, now))).toBe("");
  });

  it("reads «подготовь отклик» with a link, a one-liner or a pasted listing", () => {
    expect(parseApplyCommand("Что по проекту X?")).toBeUndefined();
    expect(parseApplyCommand("подготовь отклик")).toBeNull();
    expect(parseApplyCommand("Подготовь отклик https://jobs.acme.dev/roles/42.")).toEqual({
      url: "https://jobs.acme.dev/roles/42", title: UNKNOWN_TITLE, org: "acme.dev", notes: "", track: "work"
    });
    expect(parseApplyCommand("Зару, подготовь отклик на стажировку AI Intern в Helix Labs https://helix.example/job")).toMatchObject({
      url: "https://helix.example/job", title: "AI Intern", org: "Helix Labs", notes: ""
    });
    const pasted = parseApplyCommand("собери заявку:\nSummer research program in a genomics lab.\nDeadline January 15.");
    expect(pasted).toMatchObject({ title: UNKNOWN_TITLE, org: "", track: "research" });
    expect(pasted?.notes).toContain("genomics lab");
    expect(parseApplyCommand("отклик на https://x.dev/a")).toMatchObject({ url: "https://x.dev/a" });
  });

  it("takes the role and organization from the research", () => {
    expect(parseResearch("### Кратко\nok\nПОЗИЦИЯ: Data Intern | Acme\nСРОК: 2027-01-10")).toEqual({
      research: "### Кратко\nok", deadline: "2027-01-10", position: { title: "Data Intern", org: "Acme" }
    });
    expect(parseResearch("### Кратко\nok\nСРОК: нет").position).toBeUndefined();
  });

  it("keeps nested CV bullets under their project", () => {
    const html = cvHtml("## Projects\n- **Zaru AI** — app\n  - Telegram bot\n  - 190 tests\n- **Quorum** — RAG\n\n## Skills\n- TS");
    expect(html).toContain('<ul>\n<li><strong>Zaru AI</strong> — app\n<ul class="sub">\n<li>Telegram bot</li>\n<li>190 tests</li>\n</ul>\n</li>\n<li><strong>Quorum</strong> — RAG\n</li></ul>');
    expect(html.match(/<ul/g)?.length).toBe(html.match(/<\/ul>/g)?.length);
  });
});
