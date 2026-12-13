import { describe, expect, it } from "vitest";
import { SpeechEndpointer, type EndpointDecision } from "./endpointing";

const QUIET = 0.004;
const VOICE = 0.08;

/** Feeds a loudness timeline (ms of each level) at 100 ms steps; returns the first final decision. */
function run(
  endpointer: SpeechEndpointer,
  timeline: Array<[level: number, ms: number]>
): { decision: EndpointDecision; at: number } {
  let now = 0;
  for (const [level, ms] of timeline) {
    for (let step = 0; step < ms; step += 100) {
      now += 100;
      const decision = endpointer.update(level, now);
      if (decision !== "continue") return { decision, at: now };
    }
  }
  return { decision: "continue", at: now };
}

const options = { pauseMs: 2_000, waitForSpeechMs: 7_000, maxMs: 60_000 };

describe("hands-free endpointing", () => {
  it("sends after the user stops talking", () => {
    const result = run(new SpeechEndpointer(options, 0), [
      [QUIET, 500],
      [VOICE, 3_000],
      [QUIET, 5_000]
    ]);
    expect(result.decision).toBe("send");
    // 0.5 s calibration + 3 s speech + 2 s pause
    expect(result.at).toBeGreaterThanOrEqual(5_500);
    expect(result.at).toBeLessThan(6_000);
  });

  it("waits through a thinking pause shorter than the limit", () => {
    const result = run(new SpeechEndpointer(options, 0), [
      [QUIET, 500],
      [VOICE, 2_000],
      [QUIET, 1_800],
      [VOICE, 2_000],
      [QUIET, 5_000]
    ]);
    expect(result.decision).toBe("send");
    expect(result.at).toBeGreaterThan(8_000);
  });

  it("is more patient right after a short start", () => {
    const result = run(new SpeechEndpointer(options, 0), [
      [QUIET, 500],
      [VOICE, 600],
      [QUIET, 2_800],
      [VOICE, 1_500],
      [QUIET, 5_000]
    ]);
    expect(result.decision).toBe("send");
    expect(result.at).toBeGreaterThan(5_000);
  });

  it("cancels when nobody speaks and ignores single clicks", () => {
    const endpointer = new SpeechEndpointer(options, 0);
    const result = run(endpointer, [
      [QUIET, 2_000],
      [VOICE, 100],
      [QUIET, 6_000]
    ]);
    expect(result.decision).toBe("cancel");
    expect(endpointer.speechDetected).toBe(false);
  });

  it("does not send a cough or a short knock", () => {
    const result = run(new SpeechEndpointer(options, 0), [
      [QUIET, 500],
      [VOICE, 200],
      [QUIET, 8_000]
    ]);
    expect(result.decision).toBe("cancel");
  });

  it("adapts to a noisy room", () => {
    const result = run(new SpeechEndpointer(options, 0), [
      [0.03, 500],
      [0.035, 8_000]
    ]);
    expect(result.decision).toBe("cancel");
  });
});
