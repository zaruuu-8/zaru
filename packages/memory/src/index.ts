import { createId, nowIso, type CreateMemoryInput, type MemoryDocument } from "@zaru/shared";
import { parseDocument, stringify } from "yaml";

export interface ParsedMarkdownMemory {
  frontmatter: Record<string, unknown>;
  body: string;
}

export const defaultBrainFolders = [
  "Inbox",
  "Memories",
  "Daily",
  "Conversations",
  "Tasks",
  "Workflows",
  "Artifacts",
  ".trash"
] as const;

export function parseFrontmatter(markdown: string): ParsedMarkdownMemory {
  if (!markdown.startsWith("---\n")) {
    return { frontmatter: {}, body: markdown };
  }
  const end = markdown.indexOf("\n---", 4);
  if (end === -1) {
    return { frontmatter: {}, body: markdown };
  }
  const raw = markdown.slice(4, end).trim();
  const body = markdown.slice(end + 4).replace(/^\n/, "");
  try {
    const value = parseDocument(raw).toJSON();
    return { frontmatter: isRecord(value) ? value : {}, body };
  } catch {
    return { frontmatter: {}, body };
  }
}

export function toFrontmatter(input: Record<string, unknown>): string {
  return `---\n${stringify(input, { lineWidth: 0 }).trimEnd()}\n---\n`;
}

export function updateFrontmatter(markdown: string, updates: Record<string, unknown>): string {
  if (!markdown.startsWith("---\n")) return `${toFrontmatter(updates)}${markdown}`;
  const end = markdown.indexOf("\n---", 4);
  if (end === -1) return `${toFrontmatter(updates)}${markdown}`;
  const document = parseDocument(markdown.slice(4, end));
  for (const [key, value] of Object.entries(updates)) document.set(key, value);
  const body = markdown.slice(end + 4).replace(/^\n/, "");
  return `---\n${document.toString({ lineWidth: 0 }).trimEnd()}\n---\n${body}`;
}

export function safeMemoryFilename(title: string): string {
  const slug = title
    .normalize("NFC")
    .split("")
    .filter((character) => character.charCodeAt(0) > 31)
    .join("")
    .replace(/[<>:"/\\|?*]/g, "")
    .replace(/^\.+|\.+$/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .slice(0, 80);
  return `${slug || "Untitled Memory"}.md`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function buildMemoryMarkdown(input: CreateMemoryInput): MemoryDocument {
  const createdAt = nowIso();
  const id = createId("memory");
  const title = input.title.trim();
  const frontmatter = {
    id,
    type: input.type,
    title,
    aliases: [],
    created_at: createdAt,
    updated_at: createdAt,
    confidence: 0.8,
    status: input.status,
    sources: input.sources
  };
  const markdown = `${toFrontmatter(frontmatter)}# ${title}\n\n${input.markdown.trim()}\n`;
  return {
    id,
    path: `${input.folder ?? "Inbox"}/${safeMemoryFilename(title)}`,
    title,
    markdown,
    frontmatter,
    updatedAt: createdAt
  };
}

export function keywordScore(query: string, title: string, markdown: string): number {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const haystack = `${title}\n${markdown}`.toLowerCase();
  return (
    terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0) /
    Math.max(terms.length, 1)
  );
}

export function excerptFor(query: string, markdown: string): string {
  const normalized = markdown
    .replace(/^---[\s\S]*?---\n/, "")
    .replace(/\s+/g, " ")
    .trim();
  const firstTerm = query.toLowerCase().split(/\s+/).find(Boolean);
  if (!firstTerm) return normalized.slice(0, 180);
  const index = normalized.toLowerCase().indexOf(firstTerm);
  if (index === -1) return normalized.slice(0, 180);
  return normalized.slice(Math.max(0, index - 60), index + 160);
}
