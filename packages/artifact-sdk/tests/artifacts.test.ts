import { describe, expect, it } from "vitest";
import { artifactToText, checklistArtifactDataSchema, createDemoArtifacts } from "../src";

describe("artifacts", () => {
  it("creates typed demo artifacts", () => {
    const artifacts = createDemoArtifacts("conversation_1");
    expect(artifacts.some((artifact) => artifact.type === "mermaid")).toBe(true);
    const checklist = artifacts.find((artifact) => artifact.type === "checklist");
    expect(checklistArtifactDataSchema.safeParse(checklist?.data).success).toBe(true);
  });

  it("exports readable text", () => {
    const artifact = createDemoArtifacts("conversation_1")[0];
    expect(artifactToText(artifact)).toContain("AI Study Assistant");
  });
});
