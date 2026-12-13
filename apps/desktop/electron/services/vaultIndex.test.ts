import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { VaultIndex } from "./vaultIndex.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true }))
  );
});

describe("Obsidian Vault FTS index", () => {
  it("indexes Unicode notes, marks private folders, and excludes hidden data", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-vault-"));
    temporaryRoots.push(root);
    const vault = path.join(root, "Second Brain");
    await fs.mkdir(path.join(vault, ".obsidian"), { recursive: true });
    await fs.mkdir(path.join(vault, "journal"), { recursive: true });
    await fs.mkdir(path.join(vault, "wiki"), { recursive: true });
    await fs.mkdir(path.join(vault, ".trash"), { recursive: true });
    await fs.writeFile(
      path.join(vault, "wiki", "Проект.md"),
      "---\ntitle: Проект Зару\nmeta:\n  owner: user\n---\n# Проект\nЛокальный ассистент запуск."
    );
    await fs.writeFile(
      path.join(vault, "journal", "Private.md"),
      "# Private\nСекретный запуск проекта."
    );
    await fs.writeFile(path.join(vault, ".trash", "Ignored.md"), "# Ignored\nзапуск");

    const index = new VaultIndex(path.join(root, "vault.sqlite3"));
    expect(await index.rebuild(vault)).toBe(2);
    const results = index.search({ query: "запуск", limit: 10 });
    expect(results).toHaveLength(2);
    expect(results.some((result) => result.path === path.join("wiki", "Проект.md"))).toBe(true);
    expect(results.find((result) => result.path.startsWith("journal"))?.sensitive).toBe(true);
    await index.close();
  });

  it("updates the index after watcher changes", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-watch-"));
    temporaryRoots.push(root);
    const vault = path.join(root, "Vault");
    await fs.mkdir(path.join(vault, ".obsidian"), { recursive: true });
    await fs.mkdir(path.join(vault, "Zaru AI", "Inbox"), { recursive: true });
    const index = new VaultIndex(path.join(root, "watch.sqlite3"));
    await index.rebuild(vault);
    await index.watch(vault, () => undefined);
    await fs.writeFile(
      path.join(vault, "Zaru AI", "Inbox", "Новая.md"),
      "# Новая\nУникальная ракета."
    );
    await waitFor(() => index.search({ query: "ракета", limit: 5 }).length === 1);
    expect(index.search({ query: "ракета", limit: 5 })[0]?.title).toBe("Новая");
    await index.close();
  });
});

async function waitFor(predicate: () => boolean): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
  throw new Error("Timed out waiting for Vault watcher.");
}
