import { describe, expect, it } from "vitest";
import { detectTextLanguage } from "@zaru/shared";
import { mayShareSensitiveContext } from "./localStore.js";
import { parseComputerActions } from "./computerService.js";
import { redactCodexOutput } from "./codexService.js";

describe("assistant safety policies", () => {
  it("requires one-time approval for sensitive Vault context", () => {
    expect(mayShareSensitiveContext(true, "ask", false)).toBe(false);
    expect(mayShareSensitiveContext(true, "ask", true)).toBe(true);
    expect(mayShareSensitiveContext(true, "localOnly", true)).toBe(false);
    expect(mayShareSensitiveContext(true, "always", false)).toBe(true);
    expect(mayShareSensitiveContext(false, "localOnly", false)).toBe(true);
  });

  it("builds bounded local computer actions without arbitrary scripts", () => {
    expect(parseComputerActions("Open TextEdit and type Zaru systems online")).toEqual([
      { type: "openApp", appName: "TextEdit", label: "Open TextEdit" },
      { type: "type", text: "Zaru systems online", label: "Type confirmed text", sensitive: false }
    ]);
    expect(parseComputerActions("run rm -rf everything")).toEqual([]);
  });

  it("redacts secrets from Codex output and detects reply language", () => {
    expect(redactCodexOutput("token=secret-value sk-abcdefghijklmnop")).toBe(
      "[redacted] [redacted]"
    );
    expect(detectTextLanguage("Привет, Зару")).toBe("ru-RU");
    expect(detectTextLanguage("Hello Zaru")).toBe("en-US");
  });
});
