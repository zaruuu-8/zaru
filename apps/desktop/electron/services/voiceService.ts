import fs from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import {
  ZaruError,
  type LocalVoiceStatus,
  type VoiceTranscribeInput,
  type VoiceTranscription
} from "@zaru/shared";
import { cleanTranscript } from "./voiceTranscript.js";

const HF = "https://huggingface.co";
const MODELS = {
  turbo: {
    file: "ggml-large-v3-turbo-q5_0.bin",
    url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin`,
    name: "Whisper large-v3-turbo (q5_0)"
  },
  small: {
    file: "ggml-small.bin",
    url: `${HF}/ggerganov/whisper.cpp/resolve/main/ggml-small.bin`,
    name: "Whisper small multilingual"
  }
} as const;
/** Silero VAD for whisper.cpp: drops silence, typing and noise before decoding. */
const VAD = {
  file: "ggml-silero-v6.2.0.bin",
  url: `${HF}/ggml-org/whisper-vad/resolve/main/ggml-silero-v6.2.0.bin`
};
/** Free ~1 GB of model memory after this long without a voice command. */
const SERVER_IDLE_MS = 10 * 60_000;
const SERVER_START_TIMEOUT_MS = 30_000;

export type SttModel = keyof typeof MODELS;

export interface TranscribeOptions {
  model?: SttModel;
  /** Names and terms Whisper should expect, e.g. "Zaru, Claude Code, Cursor". */
  vocabulary?: string;
  /** Older profiles pinned a model file path in settings. */
  legacyModelPath?: string;
}

interface ResolvedSetup {
  cli?: string;
  server?: string;
  modelPath?: string;
  modelName: string;
  vadPath?: string;
}

export class VoiceService {
  private downloading = false;
  private progress = 0;
  private readonly server = new WhisperServer();

  constructor(private readonly userDataPath: string) {}

  async status(options: TranscribeOptions = {}): Promise<LocalVoiceStatus> {
    const setup = await this.resolve(options);
    return {
      ...(setup.cli ? { binaryPath: setup.cli } : {}),
      ...(setup.modelPath ? { modelPath: setup.modelPath } : {}),
      binaryInstalled: Boolean(setup.cli || setup.server),
      modelInstalled: Boolean(setup.modelPath),
      downloading: this.downloading,
      progress: this.progress,
      modelName: setup.modelName,
      ...(!setup.cli && !setup.server
        ? { message: "Install whisper.cpp (brew install whisper-cpp) to enable local transcription." }
        : {})
    };
  }

  /** Downloads the turbo model and the VAD model (skips files that are already present). */
  async installModel(): Promise<LocalVoiceStatus> {
    if (this.downloading) return this.status();
    this.downloading = true;
    this.progress = 0;
    try {
      await this.download(VAD.url, this.modelFile(VAD.file), 0, 0.02);
      await this.download(MODELS.turbo.url, this.modelFile(MODELS.turbo.file), 0.02, 0.98);
      this.progress = 1;
      return this.status();
    } finally {
      this.downloading = false;
    }
  }

  /** Starts the resident server early (e.g. when the microphone opens) to hide model load time. */
  async warmUp(options: TranscribeOptions = {}): Promise<void> {
    const setup = await this.resolve(options);
    if (setup.server && setup.modelPath) {
      await this.server
        .ensure(serverConfig(setup, options.vocabulary))
        .catch(() => undefined);
    }
  }

  async transcribe(
    input: VoiceTranscribeInput,
    options: TranscribeOptions = {}
  ): Promise<VoiceTranscription> {
    const setup = await this.resolve(options);
    if ((!setup.cli && !setup.server) || !setup.modelPath) {
      throw new ZaruError(
        "PROVIDER_NOT_CONFIGURED",
        "Local Whisper binary or model is not installed."
      );
    }
    const temporaryDirectory = path.join(this.userDataPath, "voice-temp");
    await fs.mkdir(temporaryDirectory, { recursive: true });
    const id = crypto.randomUUID();
    const inputPath = path.join(temporaryDirectory, `${id}.${audioExtension(input.mimeType)}`);
    const wavPath = path.join(temporaryDirectory, `${id}.wav`);
    const outputBase = path.join(temporaryDirectory, `${id}-transcript`);
    const startedAt = Date.now();
    try {
      await fs.writeFile(inputPath, Buffer.from(input.audioBase64, "base64"));
      // The renderer already sends 16 kHz mono WAV; older clients may still send compressed audio.
      if (input.mimeType === "audio/wav") await fs.copyFile(inputPath, wavPath);
      else await convertToWav(inputPath, wavPath);

      let raw: string;
      if (setup.server) {
        await this.server.ensure(serverConfig(setup, options.vocabulary));
        raw = await this.server.transcribe(wavPath);
      } else {
        await runProcess(setup.cli!, [
          ...decodeArgs(setup, options.vocabulary),
          "-f",
          wavPath,
          "-np",
          "-otxt",
          "-of",
          outputBase
        ]);
        raw = await fs.readFile(`${outputBase}.txt`, "utf8");
      }
      const text = cleanTranscript(raw);
      if (!text) {
        throw new ZaruError("VOICE_CONNECTION_FAILED", "Local Whisper did not detect speech.");
      }
      return {
        text,
        model: `whisper.cpp/${path.basename(setup.modelPath, ".bin")}`,
        durationMs: Date.now() - startedAt
      };
    } finally {
      await Promise.all([
        fs.rm(inputPath, { force: true }),
        fs.rm(wavPath, { force: true }),
        fs.rm(`${outputBase}.txt`, { force: true })
      ]);
    }
  }

  shutdown(): void {
    this.server.stop();
  }

  defaultModelPath(): string {
    return this.modelFile(MODELS.small.file);
  }

  private modelFile(file: string): string {
    return path.join(this.userDataPath, "models", "whisper", file);
  }

  private async resolve(options: TranscribeOptions): Promise<ResolvedSetup> {
    const cli = await findExecutable([
      process.env.WHISPER_CPP_BINARY,
      "/opt/homebrew/bin/whisper-cli",
      "/usr/local/bin/whisper-cli"
    ]);
    const server = await findExecutable([
      "/opt/homebrew/bin/whisper-server",
      "/usr/local/bin/whisper-server"
    ]);
    // Prefer the requested model, then fall back to whatever is installed.
    const order: SttModel[] = options.model === "small" ? ["small", "turbo"] : ["turbo", "small"];
    let modelPath: string | undefined;
    let modelName: string = MODELS[order[0]!].name;
    for (const key of order) {
      const candidate =
        key === "small" && options.legacyModelPath
          ? options.legacyModelPath
          : this.modelFile(MODELS[key].file);
      if (await fileExists(candidate)) {
        modelPath = candidate;
        modelName = MODELS[key].name;
        break;
      }
    }
    const vad = this.modelFile(VAD.file);
    return {
      ...(cli ? { cli } : {}),
      ...(server ? { server } : {}),
      ...(modelPath ? { modelPath } : {}),
      modelName,
      ...((await fileExists(vad)) ? { vadPath: vad } : {})
    };
  }

  private async download(url: string, target: string, from: number, to: number): Promise<void> {
    if (await fileExists(target)) return;
    const temporary = `${target}.download`;
    try {
      await fs.mkdir(path.dirname(target), { recursive: true });
      const response = await fetch(url, { redirect: "follow" });
      if (!response.ok || !response.body)
        throw new Error(`Model download failed with HTTP ${response.status}.`);
      const expectedHash = normaliseEtag(response.headers.get("etag"));
      const expectedBytes = Number(response.headers.get("content-length") ?? 0);
      const handle = await fs.open(temporary, "w");
      const reader = response.body.getReader();
      const hash = crypto.createHash("sha256");
      let received = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          await handle.write(value);
          hash.update(value);
          received += value.byteLength;
          const share = expectedBytes > 0 ? received / expectedBytes : 0.5;
          this.progress = Math.min(0.99, from + (to - from) * share);
        }
      } finally {
        await handle.close();
      }
      const actualHash = hash.digest("hex");
      if (expectedHash && expectedHash !== actualHash) {
        throw new ZaruError(
          "VOICE_CONNECTION_FAILED",
          "Whisper model checksum verification failed."
        );
      }
      if (expectedBytes > 0 && received !== expectedBytes) {
        throw new ZaruError("VOICE_CONNECTION_FAILED", "Whisper model download was incomplete.");
      }
      await fs.rename(temporary, target);
      await fs.writeFile(`${target}.sha256`, `${actualHash}\n`, "utf8");
    } finally {
      await fs.rm(temporary, { force: true }).catch(() => undefined);
    }
  }
}

/** Decoding flags shared by whisper-cli and whisper-server. */
export function decodeArgs(
  setup: { modelPath?: string; vadPath?: string },
  vocabulary?: string
): string[] {
  return [
    "-m",
    setup.modelPath ?? "",
    "-l",
    "auto",
    "-nt",
    // Never emit [BLANK_AUDIO], (typing) and similar non-speech tokens.
    "-sns",
    ...(setup.vadPath ? ["--vad", "-vm", setup.vadPath] : []),
    ...(vocabulary?.trim() ? ["--prompt", vocabulary.trim()] : [])
  ];
}

interface ServerConfig {
  binary: string;
  args: string[];
}

function serverConfig(setup: ResolvedSetup, vocabulary?: string): ServerConfig {
  return { binary: setup.server!, args: decodeArgs(setup, vocabulary) };
}

/**
 * Resident `whisper-server` bound to 127.0.0.1 on a free port: the model stays
 * loaded, so a command takes ~1.2 s instead of ~2 s, and silence returns in ~20 ms.
 */
class WhisperServer {
  private child: ChildProcess | undefined;
  private port = 0;
  private key = "";
  private ready: Promise<void> | undefined;
  private idleTimer: NodeJS.Timeout | undefined;

  async ensure(config: ServerConfig): Promise<void> {
    const key = JSON.stringify(config);
    if (this.ready && key === this.key) return this.ready;
    this.stop();
    this.key = key;
    this.ready = this.start(config);
    this.ready.catch(() => this.stop());
    return this.ready;
  }

  async transcribe(wavPath: string): Promise<string> {
    this.touch();
    const form = new FormData();
    const bytes = await fs.readFile(wavPath);
    form.append("file", new Blob([bytes], { type: "audio/wav" }), "command.wav");
    form.append("response_format", "json");
    const response = await fetch(`http://127.0.0.1:${this.port}/inference`, {
      method: "POST",
      body: form
    });
    if (!response.ok) {
      throw new ZaruError("VOICE_CONNECTION_FAILED", `Whisper server returned HTTP ${response.status}.`);
    }
    const result = (await response.json()) as { text?: string; error?: string };
    if (result.error) throw new ZaruError("VOICE_CONNECTION_FAILED", result.error);
    return result.text ?? "";
  }

  stop(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.child?.kill();
    this.child = undefined;
    this.ready = undefined;
    this.key = "";
  }

  private async start(config: ServerConfig): Promise<void> {
    this.port = await freePort();
    const child = spawn(
      config.binary,
      [...config.args, "--host", "127.0.0.1", "--port", String(this.port)],
      { stdio: ["ignore", "ignore", "ignore"] }
    );
    this.child = child;
    child.once("exit", () => {
      if (this.child === child) {
        this.child = undefined;
        this.ready = undefined;
        this.key = "";
      }
    });
    const deadline = Date.now() + SERVER_START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (this.child !== child) throw new Error("Whisper server exited during start-up.");
      const up = await fetch(`http://127.0.0.1:${this.port}/`)
        .then((response) => response.ok)
        .catch(() => false);
      if (up) {
        this.touch();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error("Whisper server did not start in time.");
  }

  private touch(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(), SERVER_IDLE_MS);
    this.idleTimer.unref();
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function convertToWav(inputPath: string, outputPath: string): Promise<void> {
  if (process.platform !== "darwin") {
    throw new ZaruError(
      "PLATFORM_UNSUPPORTED",
      "Local audio conversion is currently implemented for macOS."
    );
  }
  await runProcess("afconvert", [
    inputPath,
    outputPath,
    "-f",
    "WAVE",
    "-d",
    "LEI16@16000",
    "-c",
    "1"
  ]).catch((error: unknown) => {
    throw new ZaruError(
      "VOICE_CONNECTION_FAILED",
      `Audio conversion failed (afconvert cannot decode this recording): ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  });
}

function runProcess(command: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new ZaruError("VOICE_CONNECTION_FAILED", stderr.trim() || `${command} failed.`))
    );
  });
}

async function findExecutable(candidates: Array<string | undefined>): Promise<string | undefined> {
  for (const candidate of candidates) {
    if (candidate && (await fileExists(candidate))) return candidate;
  }
  return undefined;
}

async function fileExists(candidate: string): Promise<boolean> {
  return (await fs.stat(candidate).catch(() => undefined))?.isFile() ?? false;
}

function audioExtension(mimeType: string): string {
  if (mimeType.includes("mp4") || mimeType.includes("m4a")) return "m4a";
  if (mimeType.includes("wav")) return "wav";
  if (mimeType.includes("ogg")) return "ogg";
  return "webm";
}

function normaliseEtag(value: string | null): string | undefined {
  if (!value) return undefined;
  const cleaned = value.replace(/^W\//, "").replaceAll('"', "");
  return /^[a-f0-9]{64}$/i.test(cleaned) ? cleaned.toLowerCase() : undefined;
}
