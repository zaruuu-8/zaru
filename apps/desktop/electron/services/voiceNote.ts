import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppSettings } from "@zaru/shared";
import { ffmpegBinary } from "./content/styleStudy.js";
import type { SpeechService } from "./speechService.js";

/**
 * Renders text as an OGG/Opus voice note in Zaru's voice (the user's TTS settings);
 * undefined when speech is unavailable. The caller deletes the file.
 */
export async function renderVoiceNote(
  speech: SpeechService,
  settings: AppSettings,
  text: string
): Promise<string | undefined> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-voice-"));
  try {
    const parts = await speech.renderToFiles(
      text.slice(0, 3_000),
      {
        engine: settings.ttsEngine,
        systemVoice: settings.ttsVoice,
        piperVoiceRu: settings.piperVoiceRu,
        piperVoiceEn: settings.piperVoiceEn,
        rate: settings.speechRate
      },
      dir
    );
    if (!parts.length) return undefined;
    const out = path.join(os.tmpdir(), `zaru-voice-${Date.now()}-${process.pid}.ogg`);
    const inputs = parts.flatMap((part) => ["-i", part]);
    const filter = `${parts.map((_, index) => `[${index}:a]`).join("")}concat=n=${parts.length}:v=0:a=1[a]`;
    await new Promise<void>((resolve, reject) =>
      execFile(
        ffmpegBinary(),
        ["-hide_banner", "-loglevel", "error", "-y", ...inputs, "-filter_complex", filter, "-map", "[a]", "-ac", "1", "-c:a", "libopus", "-b:a", "32k", out],
        { timeout: 120_000 },
        (error) => (error ? reject(error) : resolve())
      )
    );
    return out;
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
}
