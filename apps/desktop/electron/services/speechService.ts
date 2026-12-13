import { spawn, type ChildProcess } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { cleanForSpeech, isCyrillic, splitForSpeech } from "./speechText.js";
import { speakNumbersRu } from "./speechNumbersRu.js";

export interface SystemVoice {
  name: string;
  locale: string;
}

export interface SpeechOptions {
  engine: "piper" | "system";
  /** macOS voice for the `say` fallback. */
  systemVoice?: string;
  piperVoiceRu: string;
  piperVoiceEn: string;
  rate: number;
}

export interface PiperPaths {
  python: string;
  /** native/tts/tts_server.py */
  script: string;
  /** Piper voice models (*.onnx + *.onnx.json). */
  modelsDir: string;
  /** Kokoro English model (kokoro-v1.0.int8.onnx + voices-v1.0.bin). */
  kokoroDir?: string;
  /** Vosk Russian TTS models: <voskDir>/<model>/model.onnx (57 Russian speakers). */
  voskDir?: string;
  tempDir: string;
}

/** Kokoro English voices offered in Settings (British male first: the JARVIS-like ones). */
export const KOKORO_VOICES = [
  "kokoro-bm_george",
  "kokoro-bm_fable",
  "kokoro-bm_lewis",
  "kokoro-bm_daniel",
  "kokoro-bf_emma",
  "kokoro-am_michael"
];

/** Vosk Russian speakers offered in Settings: "ru_vosk-<speaker>" (male first, then female). */
export const VOSK_VOICES = [
  "chonishvili_sergei",
  "knyazev_igor",
  "kyznetsov_vsevolod",
  "prometey",
  "zlatoustov_ivan",
  "lazarev_yurii",
  "shabrov_dmitrii",
  "che_daniel",
  "vedi_irina",
  "urbanskaya_natalia"
].map((speaker) => `ru_vosk-${speaker}`);

/** The unpacked Vosk TTS model folder inside `voskDir`, if one is installed. */
export function voskModelDir(voskDir: string | undefined): string | undefined {
  if (!voskDir) return undefined;
  try {
    return fs
      .readdirSync(voskDir)
      .sort()
      .reverse()
      .map((name) => path.join(voskDir, name))
      .find((dir) => fs.existsSync(path.join(dir, "model.onnx")));
  } catch {
    return undefined;
  }
}

const SAY = "/usr/bin/say";
const AFPLAY = "/usr/bin/afplay";
const BASE_WORDS_PER_MINUTE = 180;
/** Free the voices' memory after this long without speech; restart costs ~1 s. */
const PIPER_IDLE_MS = 10 * 60_000;
const PIPER_TIMEOUT_MS = 20_000;

/**
 * One voice for everything Zaru says, played from the main process so it works
 * with the window hidden. Piper (local neural voices) first, macOS `say` as fallback.
 */
export class SpeechService {
  private generation = 0;
  private active = false;
  private player: ChildProcess | undefined;
  private voiceCache: SystemVoice[] | undefined;
  private readonly piper: PiperWorker | undefined;

  constructor(private readonly piperPaths?: PiperPaths) {
    if (piperPaths) this.piper = new PiperWorker(piperPaths);
  }

  /** Resolves when playback ends; `false` if it was interrupted by stop() or a newer utterance. */
  async speak(raw: string, options: SpeechOptions): Promise<boolean> {
    this.stop();
    const generation = ++this.generation;
    const text = speakNumbersRu(cleanForSpeech(raw));
    if (process.platform !== "darwin" || !text) return true;
    this.active = true;
    try {
      if (options.engine === "piper" && this.piperInstalled()) {
        try {
          return await this.speakWithPiper(text, options, generation);
        } catch (error) {
          console.warn("Piper TTS failed, falling back to macOS say:", error);
          if (generation !== this.generation) return false;
        }
      }
      return await this.speakWithSay(text, options, generation);
    } finally {
      if (generation === this.generation) this.active = false;
    }
  }

  /**
   * Renders speech to audio files in `dir` without playing it (voice notes for Telegram).
   * Piper/Kokoro WAV chunks when installed, otherwise one AIFF from macOS `say`.
   */
  async renderToFiles(raw: string, options: SpeechOptions, dir: string): Promise<string[]> {
    const text = speakNumbersRu(cleanForSpeech(raw));
    if (process.platform !== "darwin" || !text) return [];
    if (options.engine === "piper" && this.piperInstalled() && this.piper && this.piperPaths) {
      try {
        // The voice worker may only write inside its own temp folder: render there, then move.
        const voiceFor = this.piperVoiceFor(options);
        fs.mkdirSync(this.piperPaths.tempDir, { recursive: true });
        const files: string[] = [];
        for (const [index, chunk] of splitForSpeech(text).entries()) {
          const scratch = path.join(this.piperPaths.tempDir, `note-${crypto.randomUUID()}.wav`);
          const out = path.join(dir, `chunk-${String(index).padStart(3, "0")}.wav`);
          try {
            await this.piper.synthesize(chunk, voiceFor(chunk), options.rate, scratch);
            await fs.promises.copyFile(scratch, out);
          } finally {
            fs.rm(scratch, { force: true }, () => undefined);
          }
          files.push(out);
        }
        return files;
      } catch (error) {
        console.warn("Piper voice note failed, falling back to macOS say:", error);
      }
    }
    const voices = await this.voices();
    const out = path.join(dir, "say.aiff");
    const args = ["-o", out, "-r", String(Math.round(BASE_WORDS_PER_MINUTE * options.rate))];
    if (options.systemVoice && voices.some((voice) => voice.name === options.systemVoice)) {
      args.push("-v", options.systemVoice);
    }
    await new Promise<void>((resolve, reject) => {
      const child = spawn(SAY, args, { stdio: ["pipe", "ignore", "ignore"] });
      child.once("error", reject);
      child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`say exited ${code}`))));
      child.stdin?.on("error", () => undefined);
      child.stdin?.end(text);
    });
    return [out];
  }

  stop(): void {
    this.generation += 1;
    this.active = false;
    this.player?.kill();
    this.player = undefined;
  }

  get speaking(): boolean {
    return this.active;
  }

  piperInstalled(): boolean {
    const paths = this.piperPaths;
    return Boolean(
      paths &&
        fs.existsSync(paths.python) &&
        fs.existsSync(paths.script) &&
        this.piperVoices().length > 0
    );
  }

  /** Installed neural voices: Piper model names plus Kokoro voices when its model is present. */
  piperVoices(): string[] {
    const paths = this.piperPaths;
    if (!paths) return [];
    let piper: string[] = [];
    try {
      piper = fs
        .readdirSync(paths.modelsDir)
        .filter((file) => file.endsWith(".onnx"))
        .map((file) => file.slice(0, -".onnx".length))
        .sort();
    } catch {
      piper = [];
    }
    const kokoro =
      paths.kokoroDir && fs.existsSync(path.join(paths.kokoroDir, "kokoro-v1.0.int8.onnx"))
        ? KOKORO_VOICES
        : [];
    const vosk = voskModelDir(paths.voskDir) ? VOSK_VOICES : [];
    return [...kokoro, ...vosk, ...piper];
  }

  async voices(): Promise<SystemVoice[]> {
    if (this.voiceCache) return this.voiceCache;
    if (process.platform !== "darwin") return [];
    const output = await new Promise<string>((resolve) => {
      const child = spawn(SAY, ["-v", "?"], { stdio: ["ignore", "pipe", "ignore"] });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => (stdout += chunk));
      child.once("error", () => resolve(""));
      child.once("close", () => resolve(stdout));
    });
    this.voiceCache = parseVoices(output);
    return this.voiceCache;
  }

  shutdown(): void {
    this.stop();
    this.piper?.stop();
  }

  /** Same voice choice everywhere Zaru speaks: the chosen RU/EN voice, then the other one. */
  private piperVoiceFor(options: SpeechOptions): (chunk: string) => string {
    const installed = new Set(this.piperVoices());
    return (chunk) => {
      const wanted = isCyrillic(chunk) ? options.piperVoiceRu : options.piperVoiceEn;
      if (installed.has(wanted)) return wanted;
      const fallback = isCyrillic(chunk) ? options.piperVoiceEn : options.piperVoiceRu;
      return installed.has(fallback) ? fallback : [...installed][0]!;
    };
  }

  private async speakWithPiper(
    text: string,
    options: SpeechOptions,
    generation: number
  ): Promise<boolean> {
    const piper = this.piper;
    const paths = this.piperPaths;
    if (!piper || !paths) throw new Error("Piper is not configured.");
    const voiceFor = this.piperVoiceFor(options);
    fs.mkdirSync(paths.tempDir, { recursive: true });
    const chunks = splitForSpeech(text);
    const synth = (index: number) => {
      const chunk = chunks[index]!;
      const out = path.join(paths.tempDir, `tts-${crypto.randomUUID()}.wav`);
      return piper.synthesize(chunk, voiceFor(chunk), options.rate, out).then(() => out);
    };
    // Pipeline: synthesize the next chunk while the current one plays.
    let next: Promise<string> | undefined = synth(0);
    for (let index = 0; index < chunks.length; index += 1) {
      const file: string = await next!;
      next = index + 1 < chunks.length ? synth(index + 1) : undefined;
      try {
        if (generation !== this.generation) return false;
        await this.play(AFPLAY, [file]);
      } finally {
        fs.rm(file, { force: true }, () => undefined);
      }
      if (generation !== this.generation) {
        void next?.then((pending) => fs.rm(pending, { force: true }, () => undefined));
        return false;
      }
    }
    return true;
  }

  private async speakWithSay(
    text: string,
    options: SpeechOptions,
    generation: number
  ): Promise<boolean> {
    const voices = await this.voices();
    const args: string[] = [];
    if (options.systemVoice && voices.some((voice) => voice.name === options.systemVoice)) {
      args.push("-v", options.systemVoice);
    }
    args.push("-r", String(Math.round(BASE_WORDS_PER_MINUTE * options.rate)));
    if (generation !== this.generation) return false;
    // Text goes through stdin so nothing in it can be read as a flag.
    await this.play(SAY, args, text);
    return generation === this.generation;
  }

  private play(command: string, args: string[], stdin?: string): Promise<void> {
    return new Promise((resolve) => {
      const child = spawn(command, args, {
        stdio: [stdin === undefined ? "ignore" : "pipe", "ignore", "ignore"]
      });
      this.player = child;
      const finish = () => {
        if (this.player === child) this.player = undefined;
        resolve();
      };
      child.once("error", finish);
      child.once("exit", finish);
      if (stdin !== undefined && child.stdin) {
        child.stdin.on("error", () => undefined);
        child.stdin.end(stdin);
      }
    });
  }
}

interface PendingSynthesis {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

/** Long-lived `tts_server.py` process; restarted on demand after a crash or idle shutdown. */
export class PiperWorker {
  private child: ChildProcess | undefined;
  private ready: Promise<void> | undefined;
  private pending = new Map<string, PendingSynthesis>();
  private idleTimer: NodeJS.Timeout | undefined;
  private sequence = 0;

  constructor(private readonly paths: PiperPaths) {}

  async synthesize(text: string, voice: string, rate: number, out: string): Promise<void> {
    await this.start();
    const child = this.child;
    if (!child?.stdin) throw new Error("Piper worker is not running.");
    this.touch();
    const id = String((this.sequence += 1));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("Piper did not answer in time."));
      }, PIPER_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      child.stdin!.write(`${JSON.stringify({ id, text, voice, rate, out })}\n`);
    });
  }

  stop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.child?.kill();
    this.child = undefined;
    this.ready = undefined;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    fs.mkdirSync(this.paths.tempDir, { recursive: true });
    const child = spawn(
      this.paths.python,
      [
        "-I",
        this.paths.script,
        this.paths.modelsDir,
        this.paths.tempDir,
        this.paths.kokoroDir ?? "",
        voskModelDir(this.paths.voskDir) ?? ""
      ],
      { stdio: ["pipe", "pipe", "ignore"] }
    );
    this.child = child;
    this.ready = new Promise<void>((resolve, reject) => {
      const lines = readline.createInterface({ input: child.stdout! });
      lines.on("line", (line) => {
        let message: { ready?: boolean; id?: string; ok?: boolean; error?: string };
        try {
          message = JSON.parse(line) as typeof message;
        } catch {
          return;
        }
        if (message.ready) return resolve();
        const pending = message.id ? this.pending.get(message.id) : undefined;
        if (!pending || !message.id) return;
        this.pending.delete(message.id);
        clearTimeout(pending.timer);
        if (message.ok) pending.resolve();
        else pending.reject(new Error(message.error ?? "Piper synthesis failed."));
      });
      const fail = (error: Error) => {
        reject(error);
        for (const [id, pending] of this.pending) {
          clearTimeout(pending.timer);
          pending.reject(error);
          this.pending.delete(id);
        }
        if (this.child === child) {
          this.child = undefined;
          this.ready = undefined;
        }
      };
      child.once("error", fail);
      child.once("exit", (code) => fail(new Error(`Piper worker exited (${code ?? "signal"}).`)));
    });
    return this.ready;
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(), PIPER_IDLE_MS);
    this.idleTimer.unref();
  }
}

export function parseVoices(output: string): SystemVoice[] {
  return output
    .split("\n")
    .map((line) => line.match(/^(.+?)\s+([a-z]{2,3}_[A-Z0-9]{2,3})\s+#/))
    .filter((match): match is RegExpMatchArray => Boolean(match))
    .map((match) => ({ name: (match[1] ?? "").trim(), locale: match[2] ?? "" }));
}
