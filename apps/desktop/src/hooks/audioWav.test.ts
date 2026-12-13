import { describe, expect, it } from "vitest";
import { encodeWav } from "./audioWav";

describe("WAV encoder", () => {
  it("writes a 16 kHz mono PCM header that whisper.cpp accepts", () => {
    const buffer = encodeWav(new Float32Array([0, 1, -1, 2]), 16_000);
    const view = new DataView(buffer);
    const text = (offset: number) =>
      String.fromCharCode(...new Uint8Array(buffer.slice(offset, offset + 4)));
    expect(text(0)).toBe("RIFF");
    expect(text(8)).toBe("WAVE");
    expect(text(36)).toBe("data");
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(1);
    expect(view.getUint32(24, true)).toBe(16_000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(8);
    expect(buffer.byteLength).toBe(52);
    // Out-of-range samples are clamped.
    expect([0, 1, 2, 3].map((index) => view.getInt16(44 + index * 2, true))).toEqual([
      0, 32767, -32768, 32767
    ]);
  });
});
