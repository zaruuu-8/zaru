import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { duplicateKey, moveToTrash, restoreFromTrash, scanVault, tickTask, untickTask } from "./vaultCleanup.js";

const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))));

describe("vault cleanup", () => {
  it("lists duplicates, empty notes, old tasks and stalled projects; skips templates and private folders", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "zaru-clean-"));
    dirs.push(root);
    const old = new Date(Date.now() - 60 * 86_400_000);
    const put = async (rel: string, text: string, when = old) => {
      await mkdir(path.dirname(path.join(root, rel)), { recursive: true });
      await writeFile(path.join(root, rel), text);
      await utimes(path.join(root, rel), when, when);
    };
    const long = "Это достаточно длинный текст заметки, чтобы считаться настоящим содержимым и дублем.";
    await put("A.md", `# A\n\n${long}`);
    await put("Inbox/A copy.md", `# A\n\n${long}`);
    await put("Inbox/A other.md", `# A other\n\n${long}`);
    await put("Untitled.md", "");
    await put("Fresh.md", "", new Date());
    await put("Plans.md", "# Plans\n\n- [ ] Позвонить в деканат\n- [x] Готово\n");
    await put("templates/Daily.md", "");
    await put("journal/day.md", "");
    const report = await scanVault({
      root,
      managedFolder: "Zaru AI",
      cards: [{ slug: "emb", name: "Emberwatch", status: "active", updated: "2020-01-01", path: "Zaru AI/Projects/Emberwatch.md", archived: false }],
      now: new Date()
    });
    const byKind = (kind: string) => report.items.filter((item) => item.kind === kind).map((item) => item.path);
    expect(byKind("duplicate")).toHaveLength(1);
    expect(byKind("empty")).toEqual(["Untitled.md"]);
    expect(report.items.find((item) => item.kind === "task")?.title).toBe("Позвонить в деканат");
    expect(byKind("stale")).toEqual(["Zaru AI/Projects/Emberwatch.md"]);

    expect(await moveToTrash(root, "Untitled.md")).toBe(".trash/Untitled.md");
    expect(await stat(path.join(root, ".trash", "Untitled.md")).then(() => true)).toBe(true);
    await expect(moveToTrash(root, "../outside.md")).rejects.toThrow();
    expect(await tickTask(root, "Plans.md", "- [ ] Позвонить в деканат")).toBe(true);
    expect(await readFile(path.join(root, "Plans.md"), "utf8")).toContain("- [x] Позвонить в деканат");

    // Undo both.
    await restoreFromTrash(root, ".trash/Untitled.md", "Untitled.md");
    expect(await stat(path.join(root, "Untitled.md")).then(() => true)).toBe(true);
    await expect(restoreFromTrash(root, ".trash/Untitled.md", "Untitled.md")).rejects.toThrow();
    expect(await untickTask(root, "Plans.md", "- [ ] Позвонить в деканат")).toBe(true);
    expect(await readFile(path.join(root, "Plans.md"), "utf8")).toContain("- [ ] Позвонить в деканат");
  });

  it("calls notes duplicates only when headings, words and pictures all match", () => {
    const base = "---\ncreated: 2026-01-01\n---\n# Итоги\n\nТекст заметки.\n![[Скриншот 1.png]]\n";
    expect(duplicateKey(base)).toBe(duplicateKey(base.replace("2026-01-01", "2026-02-02").replace("заметки.", "заметки.   ")));
    expect(duplicateKey(base)).not.toBe(duplicateKey(base.replace("Скриншот 1", "Скриншот 2")));
    expect(duplicateKey(base)).not.toBe(duplicateKey(base.replace("# Итоги", "# Другое")));
    expect(duplicateKey(base)).not.toBe(duplicateKey(base.replace("Текст", "текст")));
  });
});
