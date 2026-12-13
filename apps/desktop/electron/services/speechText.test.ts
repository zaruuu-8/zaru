import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cleanForSpeech, isCyrillic, splitForSpeech } from "./speechText.js";
import { PiperWorker } from "./speechService.js";

describe("speech text", () => {
  it("strips Markdown and Vault citations before speaking", () => {
    const spoken = cleanForSpeech(
      [
        "## План на день",
        "",
        "- **Сдать** курсовую [Vault: Daily/2026-11-28.md]",
        "- Созвон в `19:00`, ссылка [тут](https://meet.example)",
        "",
        "```ts\nconst secret = 1;\n```",
        "Готово!"
      ].join("\n")
    );
    expect(spoken).toBe("План на день. Сдать курсовую. Созвон в 19:00, ссылка тут. Готово!");
  });

  it("keeps whole sentences together and splits long text into chunks", () => {
    const sentence = "Это предложение средней длины для проверки разбиения.";
    const chunks = splitForSpeech(Array(8).fill(sentence).join(" "), 120);
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.endsWith(".")).toBe(true);
    }
    const long = splitForSpeech(`${"слово ".repeat(80)}конец.`, 100);
    expect(long.every((chunk) => chunk.length <= 100)).toBe(true);
    expect(long.join(" ")).toContain("конец.");
  });

  it("routes Russian and English text to the matching voice", () => {
    expect(isCyrillic("Добрый вечер, сэр")).toBe(true);
    expect(isCyrillic("Good evening, sir")).toBe(false);
    expect(isCyrillic("Открой Cursor и Claude")).toBe(true);
    expect(isCyrillic("12:00")).toBe(false);
  });
});

const zaruData = path.join(os.homedir(), "Library/Application Support/@zaru/desktop");
const python = path.join(zaruData, "tts-venv/bin/python");
const voice = path.join(zaruData, "models/tts/ru_RU-dmitri-medium.onnx");
const piperReady = fs.existsSync(python) && fs.existsSync(voice);

describe.skipIf(!piperReady)("Piper worker (local install)", () => {
  it("keeps one process and synthesizes several utterances", async () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), "zaru-tts-"));
    const worker = new PiperWorker({
      python,
      script: path.resolve(__dirname, "../../native/tts/tts_server.py"),
      modelsDir: path.dirname(voice),
      kokoroDir: path.join(zaruData, "models/kokoro"),
      tempDir: temp
    });
    try {
      for (const [index, text] of ["Добрый вечер.", "Готов к вашим заданиям."].entries()) {
        const out = path.join(temp, `${index}.wav`);
        await worker.synthesize(text, "ru_RU-dmitri-medium", 1, out);
        expect(fs.statSync(out).size).toBeGreaterThan(10_000);
      }
      if (fs.existsSync(path.join(zaruData, "models/kokoro/kokoro-v1.0.int8.onnx"))) {
        const out = path.join(temp, "kokoro.wav");
        await worker.synthesize("Good evening, sir.", "kokoro-bm_george", 1, out);
        expect(fs.statSync(out).size).toBeGreaterThan(10_000);
      }
      await expect(
        worker.synthesize("x", "../escape", 1, path.join(temp, "bad.wav"))
      ).rejects.toThrow(/invalid voice/);
      await expect(
        worker.synthesize("x", "ru_RU-dmitri-medium", 1, path.join(os.tmpdir(), "outside.wav"))
      ).rejects.toThrow(/outside/);
    } finally {
      worker.stop();
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }, 30_000);
});
