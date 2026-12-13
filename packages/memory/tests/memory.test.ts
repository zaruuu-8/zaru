import { describe, expect, it } from "vitest";
import {
  buildMemoryMarkdown,
  excerptFor,
  keywordScore,
  parseFrontmatter,
  safeMemoryFilename,
  updateFrontmatter
} from "../src";

describe("memory markdown", () => {
  it("creates Obsidian-compatible Markdown with frontmatter", () => {
    const document = buildMemoryMarkdown({
      title: "AI Study Assistant",
      type: "project",
      markdown: "Launch planning memory.",
      folder: "04 Projects",
      status: "active",
      sources: []
    });
    expect(document.path).toBe("04 Projects/AI Study Assistant.md");
    expect(document.markdown).toContain("# AI Study Assistant");
    expect(parseFrontmatter(document.markdown).frontmatter.title).toBe("AI Study Assistant");
  });

  it("sanitises filenames and scores keyword matches", () => {
    expect(safeMemoryFilename("../Secret: Plan?")).toBe("Secret Plan.md");
    expect(keywordScore("study launch", "Study", "Launch plan")).toBe(1);
    expect(excerptFor("launch", "This is a launch plan for Zaru.")).toContain("launch");
  });

  it("parses nested YAML and preserves the Markdown body when updating metadata", () => {
    const source = `---\ntitle: Русский проект\nprivacy:\n  level: private\ntags:\n  - zaru\n# keep this comment\n---\n# Body\n\nOriginal text.\n`;
    const parsed = parseFrontmatter(source);
    expect(parsed.frontmatter.privacy).toEqual({ level: "private" });
    expect(parsed.frontmatter.tags).toEqual(["zaru"]);
    const updated = updateFrontmatter(source, { status: "active" });
    expect(updated).toContain("# keep this comment");
    expect(updated).toContain("# Body\n\nOriginal text.");
    expect(parseFrontmatter(updated).frontmatter.status).toBe("active");
  });

  it("uses an isolated Inbox by default and keeps Unicode filenames", () => {
    const document = buildMemoryMarkdown({
      title: "План на день",
      type: "dailyNote",
      markdown: "Три приоритета.",
      status: "active",
      sources: []
    });
    expect(document.path).toBe("Inbox/План на день.md");
  });
});
