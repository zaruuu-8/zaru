import fs from "node:fs/promises";
import path from "node:path";
import Database from "better-sqlite3";
import chokidar, { type FSWatcher } from "chokidar";
import { excerptFor, parseFrontmatter } from "@zaru/memory";
import { nowIso, type MemorySearchInput, type MemorySearchResult } from "@zaru/shared";

const ignoredDirectories = new Set([".obsidian", ".git", ".trash", ".zaru", "node_modules"]);
const sensitiveDirectories = new Set(["journal", "CRM", "finance"]);

export class VaultIndex {
  private readonly database: Database.Database;
  private watcher: FSWatcher | undefined;
  private vaultRoot: string | undefined;

  constructor(databasePath: string) {
    this.database = new Database(databasePath);
    this.database.pragma("journal_mode = WAL");
    this.database.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS vault_fts USING fts5(
        document_id UNINDEXED,
        path UNINDEXED,
        title,
        markdown,
        sensitive UNINDEXED,
        updated_at UNINDEXED,
        tokenize = 'unicode61 remove_diacritics 2'
      );
    `);
  }

  async rebuild(vaultRoot: string): Promise<number> {
    this.vaultRoot = vaultRoot;
    const files = await collectMarkdownFiles(vaultRoot);
    const replaceAll = this.database.transaction((records: IndexedRecord[]) => {
      this.database.prepare("DELETE FROM vault_fts").run();
      const insert = this.database.prepare(
        "INSERT INTO vault_fts (document_id, path, title, markdown, sensitive, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
      );
      for (const record of records) {
        insert.run(
          record.documentId,
          record.path,
          record.title,
          record.markdown,
          record.sensitive ? 1 : 0,
          record.updatedAt
        );
      }
    });
    const records: IndexedRecord[] = [];
    for (const absolutePath of files)
      records.push(await readIndexedRecord(vaultRoot, absolutePath));
    replaceAll(records);
    return records.length;
  }

  async watch(vaultRoot: string, onChanged: (count: number) => void): Promise<void> {
    await this.watcher?.close();
    this.vaultRoot = vaultRoot;
    this.watcher = chokidar.watch(vaultRoot, {
      ignoreInitial: true,
      ignored: (candidate) => isIgnoredPath(vaultRoot, candidate),
      usePolling: true,
      interval: 350,
      awaitWriteFinish: { stabilityThreshold: 250, pollInterval: 50 }
    });
    const reindex = async (absolutePath: string) => {
      try {
        await this.indexFile(vaultRoot, absolutePath);
        onChanged(this.count());
      } catch {
        // A concurrent Obsidian rename can make an intermediate path disappear.
      }
    };
    this.watcher.on("add", (file) => void reindex(file));
    this.watcher.on("change", (file) => void reindex(file));
    this.watcher.on("unlink", (file) => {
      this.remove(path.relative(vaultRoot, file));
      onChanged(this.count());
    });
    await new Promise<void>((resolve, reject) => {
      this.watcher?.once("ready", resolve);
      this.watcher?.once("error", reject);
    });
  }

  search(input: MemorySearchInput): MemorySearchResult[] {
    const expression = toFtsExpression(input.query);
    if (!expression) return [];
    const rows = this.database
      .prepare(
        `SELECT document_id, path, title,
                snippet(vault_fts, 3, '', '', ' … ', 28) AS excerpt,
                sensitive, updated_at, bm25(vault_fts, 4.0, 1.0) AS rank
           FROM vault_fts
          WHERE vault_fts MATCH ?
          ORDER BY rank ASC
          LIMIT ?`
      )
      .all(expression, input.limit) as SearchRow[];
    return rows.map((row) => ({
      documentId: row.document_id,
      path: row.path,
      title: row.title,
      excerpt: row.excerpt || row.title,
      score: Number((1 / (1 + Math.abs(row.rank))).toFixed(4)),
      matchedBy: "fts",
      sourceReferences: [],
      sensitive: Boolean(row.sensitive),
      updatedAt: validIso(row.updated_at)
    }));
  }

  count(): number {
    const row = this.database.prepare("SELECT count(*) AS count FROM vault_fts").get() as {
      count: number;
    };
    return row.count;
  }

  clear(): void {
    this.database.prepare("DELETE FROM vault_fts").run();
    this.vaultRoot = undefined;
  }

  async close(): Promise<void> {
    await this.watcher?.close();
    this.database.close();
  }

  private async indexFile(vaultRoot: string, absolutePath: string): Promise<void> {
    if (isIgnoredPath(vaultRoot, absolutePath) || !absolutePath.endsWith(".md")) return;
    const record = await readIndexedRecord(vaultRoot, absolutePath);
    const update = this.database.transaction(() => {
      this.remove(record.path);
      this.database
        .prepare(
          "INSERT INTO vault_fts (document_id, path, title, markdown, sensitive, updated_at) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .run(
          record.documentId,
          record.path,
          record.title,
          record.markdown,
          record.sensitive ? 1 : 0,
          record.updatedAt
        );
    });
    update();
  }

  private remove(relativePath: string): void {
    this.database.prepare("DELETE FROM vault_fts WHERE path = ?").run(relativePath);
  }
}

interface IndexedRecord {
  documentId: string;
  path: string;
  title: string;
  markdown: string;
  sensitive: boolean;
  updatedAt: string;
}

interface SearchRow {
  document_id: string;
  path: string;
  title: string;
  excerpt: string;
  sensitive: number;
  updated_at: string;
  rank: number;
}

async function readIndexedRecord(vaultRoot: string, absolutePath: string): Promise<IndexedRecord> {
  const markdown = await fs.readFile(absolutePath, "utf8");
  const stat = await fs.stat(absolutePath);
  const relativePath = path.relative(vaultRoot, absolutePath);
  const parsed = parseFrontmatter(markdown);
  return {
    documentId: String(parsed.frontmatter.id ?? relativePath),
    path: relativePath,
    title: String(
      parsed.frontmatter.title ?? headingTitle(parsed.body) ?? path.basename(relativePath, ".md")
    ),
    markdown,
    sensitive: sensitiveDirectories.has(relativePath.split(path.sep)[0] ?? ""),
    updatedAt: validIso(String(parsed.frontmatter.updated_at ?? stat.mtime.toISOString()))
  };
}

async function collectMarkdownFiles(root: string): Promise<string[]> {
  const files: string[] = [];
  async function visit(directory: string): Promise<void> {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || (entry.isDirectory() && ignoredDirectories.has(entry.name)))
        continue;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) await visit(absolute);
      if (entry.isFile() && entry.name.toLowerCase().endsWith(".md")) files.push(absolute);
    }
  }
  await visit(root);
  return files;
}

function isIgnoredPath(vaultRoot: string, candidate: string): boolean {
  const relative = path.relative(vaultRoot, candidate);
  return relative.split(path.sep).some((segment) => ignoredDirectories.has(segment));
}

function toFtsExpression(query: string): string {
  return query
    .normalize("NFC")
    .split(/\s+/)
    .map((term) => term.replace(/[^\p{L}\p{N}_-]/gu, "").trim())
    .filter(Boolean)
    .slice(0, 12)
    .map((term) => `"${term}"*`)
    .join(" OR ");
}

function headingTitle(body: string): string | undefined {
  return body.match(/^#\s+(.+)$/m)?.[1]?.trim();
}

function validIso(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? nowIso() : date.toISOString();
}

export function contextExcerpt(query: string, markdown: string): string {
  return excerptFor(query, markdown).slice(0, 1800);
}
