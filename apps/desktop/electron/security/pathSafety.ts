import path from "node:path";

export function assertInside(parent: string, child: string): string {
  const resolvedParent = path.resolve(parent);
  const resolvedChild = path.resolve(parent, child);
  const relative = path.relative(resolvedParent, resolvedChild);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path traversal rejected.");
  }
  return resolvedChild;
}

export function safeMarkdownName(name: string): string {
  return (
    name
      .replace(/[^a-zA-Z0-9 ._-]/g, "")
      .trim()
      .slice(0, 120) || "Untitled.md"
  );
}
