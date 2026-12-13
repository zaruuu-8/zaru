import { describe, expect, it } from "vitest";
import { DemoProvider, chooseProvider, classifyTask } from "../src";

describe("model routing", () => {
  it("uses deterministic routing for time and calculations", () => {
    expect(classifyTask("what time is it")).toBe("localDeterministic");
    expect(
      chooseProvider({ taskClass: "localDeterministic", demoMode: true, defaultProvider: "demo" })
    ).toBe("local");
  });

  it("uses Claude Code as the primary brain and demo only when asked", () => {
    const base = { taskClass: "normalConversation" as const, defaultProvider: "claudeCode" as const };
    expect(chooseProvider({ ...base, demoMode: false })).toBe("claudeCode");
    expect(chooseProvider({ ...base, demoMode: true })).toBe("demo");
  });

  it("falls back to a ready subscription or local engine, never silently to OpenAI", () => {
    expect(
      chooseProvider({
        taskClass: "normalConversation",
        demoMode: false,
        defaultProvider: "claudeCode",
        available: { claudeCode: false, ollama: true, openai: true }
      })
    ).toBe("ollama");
    expect(
      chooseProvider({
        taskClass: "normalConversation",
        demoMode: false,
        defaultProvider: "claudeCode",
        available: { claudeCode: false, ollama: false, openai: true }
      })
    ).toBe("claudeCode");
  });

  it("sends quick replies to Ollama only when enabled and ready", () => {
    const base = {
      taskClass: "simpleText" as const,
      demoMode: false,
      defaultProvider: "claudeCode" as const
    };
    expect(chooseProvider({ ...base, quickRepliesViaOllama: true, available: { ollama: true } })).toBe(
      "ollama"
    );
    expect(chooseProvider({ ...base, quickRepliesViaOllama: true, available: {} })).toBe(
      "claudeCode"
    );
    expect(chooseProvider({ ...base, available: { ollama: true } })).toBe("claudeCode");
  });

  it("streams demo text without credentials", async () => {
    const provider = new DemoProvider();
    const events = [];
    for await (const event of provider.streamText(
      { conversationId: "c1", input: "plan a launch", taskClass: "normalConversation" },
      { demoMode: true }
    )) {
      events.push(event.type);
    }
    expect(events).toContain("textDelta");
    expect(events).toContain("artifact");
  });
});
