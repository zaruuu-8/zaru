// @vitest-environment node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanTranscript } from "./voiceTranscript.js";
import { VoiceService } from "./voiceService.js";

describe("transcript filter", () => {
  it("drops what Whisper invents from silence and noise", () => {
    for (const junk of [
      "[BLANK_AUDIO]",
      ">> [BLANK_AUDIO]",
      "[typing]",
      "(tapping)",
      "ლ ლ ლ ლ ლ ლ",
      "ლლლლლ",
      ".",
      "Продолжение следует...",
      "Субтитры сделал DimaTorzok",
      "Thanks for watching!",
      "да да да да"
    ]) {
      expect(cleanTranscript(junk), junk).toBe("");
    }
  });

  it("keeps real commands in Russian, English and mixed", () => {
    expect(cleanTranscript(" Zaru, открой Claude Code и Cursor.\n")).toBe(
      "Zaru, открой Claude Code и Cursor."
    );
    expect(cleanTranscript("[BLANK_AUDIO] Are you connected to my Claude subscription?")).toBe(
      "Are you connected to my Claude subscription?"
    );
    expect(cleanTranscript("Да")).toBe("Да");
  });
});

const zaruData = path.join(os.homedir(), "Library/Application Support/@zaru/desktop");
const whisperReady =
  fs.existsSync("/opt/homebrew/bin/whisper-server") &&
  fs.existsSync(path.join(zaruData, "models/whisper/ggml-large-v3-turbo-q5_0.bin"));

describe.skipIf(!whisperReady)("local Whisper turbo (installed)", () => {
  it("ignores silence and recognises a spoken command with project names", async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "zaru-stt-"));
    // VoiceService needs the models under <userData>/models/whisper.
    fs.symlinkSync(path.join(zaruData, "models"), path.join(temp, "models"));
    const service = new VoiceService(temp);
    const options = {
      model: "turbo" as const,
      vocabulary: "Zaru, Claude, Claude Code, Codex, Cursor, Obsidian, Jarvis."
    };
    try {
      const silence = Buffer.alloc(44 + 16000 * 2 * 3);
      writeWavHeader(silence, 16000 * 2 * 3);
      await expect(
        service.transcribe({ audioBase64: silence.toString("base64"), mimeType: "audio/wav" }, options)
      ).rejects.toThrow(/did not detect speech/);

      const speech = path.join(temp, "speech.wav");
      spawnSync("/usr/bin/say", [
        "-v",
        "Milena",
        "-o",
        speech,
        "--data-format=LEI16@16000",
        "Открой Claude Code и проверь заметки в Obsidian."
      ]);
      const result = await service.transcribe(
        { audioBase64: fs.readFileSync(speech).toString("base64"), mimeType: "audio/wav" },
        options
      );
      expect(result.text).toMatch(/Claude/i);
      expect(result.text).toMatch(/Obsidian/i);
      expect(result.model).toContain("large-v3-turbo");
    } finally {
      service.shutdown();
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }, 60_000);
});

function writeWavHeader(buffer: Buffer, dataSize: number): void {
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(16000, 24);
  buffer.writeUInt32LE(32000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
}
