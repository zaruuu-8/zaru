import { describe, expect, it } from "vitest";
import { migrations, redactSensitive } from "../src";

describe("database support", () => {
  it("includes the initial migration with memory FTS", () => {
    expect(migrations[0]?.sql).toContain("memory_index_fts");
  });

  it("redacts secrets from logs", () => {
    expect(redactSensitive({ apiKey: "demo-key-secret", nested: { password: "abc" } })).toEqual({
      apiKey: "[redacted]",
      nested: { password: "[redacted]" }
    });
  });
});
