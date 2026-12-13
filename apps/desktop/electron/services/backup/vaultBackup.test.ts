import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { backupState, cloudCopy, findInHistory, keepDays, restoreFile, snapshot, type BackupDeps } from "./vaultBackup.js";

const roots: string[] = [];

async function setup(): Promise<BackupDeps> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-backup-"));
  roots.push(root);
  const vault = path.join(root, "Vault");
  await fs.mkdir(path.join(vault, "Zaru AI", "Проекты"), { recursive: true });
  await fs.writeFile(path.join(vault, "Zaru AI", "Проекты", "Курсовая.md"), "# Курсовая\nверсия 1\n");
  await fs.writeFile(path.join(vault, "index.md"), "# Index\n");
  await fs.writeFile(path.join(vault, "pic.png"), Buffer.from([0, 1, 2, 255, 254]));
  // iCloud Drive stand-in: the parent must exist, the backup folder is created.
  await fs.mkdir(path.join(root, "CloudDocs"));
  return {
    vault,
    gitDir: path.join(root, "backups", "vault.git"),
    cloudDir: path.join(root, "CloudDocs", "Zaru Backups"),
    tmpDir: path.join(root, "backups", "tmp"),
    now: new Date("2026-12-09T12:00:00")
  };
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

describe("vault backup", () => {
  it("keeps history outside the vault and restores a deleted note", async () => {
    const deps = await setup();
    const first = await snapshot(deps);
    expect(first.changed).toBe(3);
    expect(await fs.readdir(deps.vault)).not.toContain(".git");
    expect((await snapshot(deps)).changed).toBe(0);

    const note = path.join(deps.vault, "Zaru AI", "Проекты", "Курсовая.md");
    await fs.writeFile(note, "# Курсовая\nверсия 2\n");
    expect((await snapshot(deps)).changed).toBe(1);
    await fs.rm(note);
    await fs.rm(path.join(deps.vault, "pic.png"));
    await snapshot(deps);

    expect(await findInHistory(deps, "курсов")).toEqual(["Zaru AI/Проекты/Курсовая.md"]);
    await restoreFile(deps, "Zaru AI/Проекты/Курсовая.md");
    expect(await fs.readFile(note, "utf8")).toContain("версия 2");
    await restoreFile(deps, "pic.png");
    expect([...(await fs.readFile(path.join(deps.vault, "pic.png")))]).toEqual([0, 1, 2, 255, 254]);
    await expect(restoreFile(deps, "../outside.md")).rejects.toThrow();
    expect((await backupState(deps)).snapshots).toBeGreaterThanOrEqual(4);
  });

  it("writes one zip a day to the cloud folder and prunes old ones", async () => {
    const deps = await setup();
    await fs.mkdir(deps.cloudDir, { recursive: true });
    for (let day = 1; day <= 39; day += 1) {
      const date = new Date(Date.UTC(2026, 9, 30 + day)).toISOString().slice(0, 10);
      await fs.writeFile(path.join(deps.cloudDir, `Second Brain ${date}.zip`), "old");
    }
    await fs.writeFile(path.join(deps.cloudDir, "notes.txt"), "not ours");
    const result = await cloudCopy(deps);
    expect(result.file).toMatch(/Second Brain 2026-12-09\.zip$/);
    expect((await fs.stat(result.file!)).size).toBeGreaterThan(100);
    expect((await cloudCopy(deps)).skipped).toBe(true);
    const left = await fs.readdir(deps.cloudDir);
    expect(left).toContain("notes.txt");
    expect(left.filter((name) => name.endsWith(".zip")).length).toBe(11);
    const state = await backupState(deps);
    expect(state.lastCloud).toBe("2026-12-09");
  });

  it("keeps the last 7 days and one copy for each of 4 earlier weeks", () => {
    const days = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10));
    const kept = [...keepDays(days)].sort();
    expect(kept.slice(-7)).toEqual(days.slice(-7));
    expect(kept.length).toBe(11);
  });

  it("refuses when iCloud Drive is missing", async () => {
    const deps = await setup();
    await expect(cloudCopy({ ...deps, cloudDir: path.join(deps.vault, "..", "nope", "Zaru Backups") })).rejects.toThrow(/iCloud/);
  });
});
