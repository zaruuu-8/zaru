import { describe, expect, it } from "vitest";
import { systemGetDateTimeTool, validateToolInput } from "../src";

describe("tool validation", () => {
  it("rejects unexpected input for strict tools", () => {
    expect(() => validateToolInput(systemGetDateTimeTool, { extra: true })).toThrow();
  });

  it("executes deterministic local date tool", async () => {
    const result = await systemGetDateTimeTool.execute(
      {},
      {
        capabilities: {
          isMacOS: true,
          supportsAccessibilityAutomation: true,
          supportsNativeKeychain: true,
          supportsScreenCapture: true
        },
        requestPermission: async () => true,
        log: () => undefined
      }
    );
    expect(result.output.iso).toEqual(expect.any(String));
  });
});
