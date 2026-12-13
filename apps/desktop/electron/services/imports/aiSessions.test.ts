// @vitest-environment node
import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EngineHub } from "../engines/hub.js";
import type { EngineAdapter, EngineJob, EngineResult } from "../engines/types.js";
import { ProjectArchive } from "../projects/projectArchive.js";
import { cleanUserText, importAiSessions, readClaudeSessions, readCodexThreads, type SessionPaths } from "./aiSessions.js";
import { parseClaudeConversations } from "./chatgptImport.js";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "zaru-ai-sessions-")));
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

const line = (value: unknown) => `${JSON.stringify(value)}\n`;

async function fixtures(base: string): Promise<SessionPaths> {
  const claudeProjects = path.join(base, ".claude", "projects");
  const project = path.join(claudeProjects, "-Users-me-bio-career");
  await fs.mkdir(path.join(project, "memory"), { recursive: true });
  const cwd = path.join(base, "bio career");
  await fs.writeFile(
    path.join(project, "s1.jsonl"),
    [
      { type: "custom-title", customTitle: "Cancer genomics project" },
      { type: "user", cwd, timestamp: "2026-11-28T10:00:00Z", message: { content: "Хочу проект по геномике рака для портфолио <system-reminder>secret stuff</system-reminder>" } },
      { type: "assistant", timestamp: "2026-11-28T10:00:05Z", message: { content: [{ type: "thinking", thinking: "hmm" }, { type: "text", text: "План из 3 шагов." }] } },
      { type: "assistant", timestamp: "2026-11-28T10:00:06Z", message: { content: [{ type: "tool_use", name: "Bash" }] } },
      { type: "user", timestamp: "2026-11-28T10:00:07Z", message: { content: [{ type: "tool_result", content: "ls output" }] } },
      { type: "assistant", timestamp: "2026-11-28T10:00:08Z", message: { content: [{ type: "text", text: "Готово." }] } },
      { type: "user", isMeta: true, timestamp: "2026-11-28T10:01:00Z", message: { content: "<command-name>/clear</command-name>" } },
      { type: "user", isSidechain: true, timestamp: "2026-11-28T10:01:00Z", message: { content: "subagent prompt" } }
    ]
      .map(line)
      .join("")
  );
  await fs.writeFile(path.join(project, "memory", "MEMORY.md"), "- [Bio career](bio.md) — wants a bioinformatics job\n");
  // Zaru's own engine runs are not the user's sessions.
  const zaru = path.join(claudeProjects, "-Users-me-Library-Application-Support--zaru-desktop-content-x");
  await fs.mkdir(zaru, { recursive: true });
  await fs.writeFile(path.join(zaru, "z.jsonl"), line({ type: "user", message: { content: "internal prompt" } }));

  const codexHome = path.join(base, ".codex");
  await fs.mkdir(path.join(codexHome, "memories"), { recursive: true });
  await fs.writeFile(path.join(codexHome, "memories", "memory_summary.md"), "User studies biology and builds apps.\n");
  const state = path.join(codexHome, "state_5.sqlite");
  const history = path.join(codexHome, "thread_history_1.sqlite");
  execFileSync("/usr/bin/sqlite3", [
    state,
    `create table threads (id text, title text, name text, cwd text, created_at_ms int, updated_at_ms int, source text, thread_source text, archived int);
     insert into threads values ('t1','Build Nova Studio site',null,'${path.join(base, "Nova Studio")}',1764000000000,1764003600000,'vscode','user',0);
     insert into threads values ('g1','guard',null,'/x',1764000000000,1764003600000,'{"subagent":{"other":"guardian"}}','guardian_review',0);`
  ]);
  const item = (thread: string, ord: number, type: string, json: unknown) =>
    `insert into thread_items values ('${thread}', 'turn', 'i${ord}', ${ord}, 1764000000000, '${JSON.stringify(json).replace(/'/g, "''")}', '${type}');`;
  execFileSync("/usr/bin/sqlite3", [
    history,
    `create table thread_items (thread_id text, turn_id text, item_id text, rollout_ordinal int, created_at_ms int, item_json text, item_type text);
     ${item("t1", 1, "userMessage", { content: [{ type: "text", text: "# Files mentioned by the user:\n## a.zip: /x\n## My request for Codex:\nСделай сайт для Nova Studio" }] })}
     ${item("t1", 2, "reasoning", { text: "thinking" })}
     ${item("t1", 3, "agentMessage", { text: "Сделал лендинг." })}
     ${item("g1", 1, "userMessage", { content: [{ type: "text", text: "review this" }] })}`
  ]);
  return { claudeProjects, codexHome };
}

describe("Claude Code and Codex sessions", () => {
  it("reads only what the user wrote and the assistant answered", async () => {
    const base = await tempDir();
    const paths = await fixtures(base);
    const [claude, ...restClaude] = await readClaudeSessions(paths);
    expect(restClaude).toEqual([]);
    expect(claude!.title).toBe("Cancer genomics project");
    expect(claude!.cwd).toBe(path.join(base, "bio career"));
    expect(claude!.messages).toEqual([
      expect.objectContaining({ role: "user", text: "Хочу проект по геномике рака для портфолио" }),
      expect.objectContaining({ role: "assistant", text: "План из 3 шагов.\n\nГотово." })
    ]);
    const codex = await readCodexThreads(paths);
    expect(codex.map((thread) => thread.title)).toEqual(["Build Nova Studio site"]);
    expect(codex[0]!.messages.map((message) => message.text)).toEqual(["Сделай сайт для Nova Studio", "Сделал лендинг."]);
    expect(cleanUserText("<task-notification>done</task-notification>")).toBe("");
  });

  it("writes notes, routes sessions to project cards by folder, and imports both memories once", async () => {
    const base = await tempDir();
    const paths = await fixtures(base);
    const managedRoot = path.join(base, "Vault", "Zaru AI");
    const archive = new ProjectArchive(managedRoot);
    await archive.save({ name: "Bio career", area: "study", status: "active", summary: "", aliases: [], folders: [path.join(base, "bio career")], links: [], tags: [] });
    const { hub, jobs } = fakeHub((job) =>
      job.prompt.includes("сохранённая память")
        ? JSON.stringify({ facts: [{ text: "Изучает биологию и делает приложения", area: "personal", project: null, kind: "fact" }] })
        : JSON.stringify({ chats: [{ i: 1, summary: "Проект по геномике рака", project: null, items: [{ text: "Решил делать портфолио-проект по геномике рака", kind: "decision" }] }] })
    );
    const deps = { hub, archive, managedRoot, stateRoot: path.join(base, "state"), scratch: path.join(base, "scratch"), now: () => new Date(2026, 11, 10, 12) };
    const result = await importAiSessions(deps, { paths, first: true });
    expect(result.errors).toEqual([]);
    expect(result.claude?.added).toBe(1);
    expect(result.codex?.added).toBe(1);
    expect(result.memories.map((memory) => memory.label).sort()).toEqual(["Claude Code", "Codex"]);

    const note = await fs.readFile(path.join(managedRoot, "Claude Code", "2026", "2026-11-28 Cancer genomics project.md"), "utf8");
    expect(note).toContain("source: claude-code");
    expect(note).toContain("## Claude");
    expect(note).not.toContain("secret stuff");
    expect(note).not.toContain("ls output");
    // No project named by the model: the session's folder picks the card.
    const card = await archive.find("Bio career");
    expect(await fs.readFile(path.join(managedRoot, "..", archive.relPath(card!)), "utf8")).toContain("портфолио-проект по геномике рака");
    expect(await fs.readFile(path.join(managedRoot, "Обо мне", "Память из Codex.md"), "utf8")).toContain("Изучает биологию");
    await fs.access(path.join(managedRoot, "Codex", "_Треды Codex.md"));

    const calls = jobs.length;
    const again = await importAiSessions(deps, { paths });
    expect(again.claude?.added).toBe(0);
    expect(again.memories).toEqual([]);
    expect(jobs.length).toBe(calls);
  });

  it("parses a claude.ai export", () => {
    const [thread] = parseClaudeConversations(
      JSON.stringify([
        {
          uuid: "c1",
          name: "Резюме для стажировки",
          created_at: "2026-11-01T10:00:00Z",
          updated_at: "2026-11-01T11:00:00Z",
          chat_messages: [
            { sender: "human", text: "Помоги с резюме", created_at: "2026-11-01T10:00:00Z" },
            { sender: "assistant", content: [{ type: "text", text: "Давай начнём" }], created_at: "2026-11-01T10:01:00Z" }
          ]
        }
      ])
    );
    expect(thread!.title).toBe("Резюме для стажировки");
    expect(thread!.messages.map((message) => message.role)).toEqual(["user", "assistant"]);
  });
});
