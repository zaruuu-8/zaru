import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

function run(command: string, args: string[], timeoutMs = 120_000, cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 8_000_000, ...(cwd ? { cwd } : {}) },
      (error, stdout, stderr) =>
        error ? reject(new Error((stderr || error.message).trim().split("\n").slice(-3).join(" "))) : resolve(stdout)
    );
  });
}

async function exists(file: string): Promise<boolean> {
  return fs.stat(file).then(() => true).catch(() => false);
}

/**
 * Video helpers for reference analysis, built on macOS tools only: a small Swift
 * helper (AVFoundation) compiled on first use, `afconvert` for audio, and `yt-dlp`
 * for downloading links when it is installed.
 */
export class MediaTools {
  constructor(
    /** native/media/zaru_media.swift */
    private readonly swiftSource: string,
    /** Where the compiled helper is cached (<userData>/bin). */
    private readonly binDir: string
  ) {}

  private async helper(): Promise<string> {
    const binary = path.join(this.binDir, "zaru-media");
    const [source, built] = await Promise.all([
      fs.stat(this.swiftSource),
      fs.stat(binary).catch(() => undefined)
    ]);
    if (!built || built.mtimeMs < source.mtimeMs) {
      await fs.mkdir(this.binDir, { recursive: true });
      await run("/usr/bin/xcrun", ["swiftc", "-O", this.swiftSource, "-o", binary], 300_000);
    }
    return binary;
  }

  async info(video: string): Promise<{ duration: number; width: number; height: number }> {
    return JSON.parse(await run(await this.helper(), ["info", video])) as {
      duration: number;
      width: number;
      height: number;
    };
  }

  /** Evenly spaced frames (about one per 4 s, 6–16 frames) plus a contact sheet. */
  async frames(video: string, outDir: string): Promise<{ frames: string[]; sheet: string }> {
    const helper = await this.helper();
    await fs.mkdir(outDir, { recursive: true });
    const { duration } = await this.info(video);
    const count = Math.max(6, Math.min(16, Math.round(duration / 4)));
    await run(helper, ["frames", video, outDir, String(count)]);
    const frames = (await fs.readdir(outDir))
      .filter((file) => file.startsWith("frame_") && file.endsWith(".jpg"))
      .sort()
      .map((file) => path.join(outDir, file));
    const sheet = path.join(outDir, "sheet.jpg");
    await run(helper, ["sheet", sheet, "4", "300", ...frames]);
    return { frames, sheet };
  }

  /** One contact-sheet JPEG from frame images (labelled with their file names). */
  async sheet(out: string, columns: number, width: number, files: string[]): Promise<string> {
    await run(await this.helper(), ["sheet", out, String(columns), String(width), ...files]);
    return out;
  }

  /** 16 kHz mono WAV for Whisper (afconvert reads the AAC track of MP4/MOV). */
  async audio(video: string, wav: string): Promise<string> {
    await run("/usr/bin/afconvert", [video, wav, "-f", "WAVE", "-d", "LEI16@16000", "-c", "1"]);
    return wav;
  }

  async ytDlp(): Promise<string | undefined> {
    for (const candidate of [
      "/opt/homebrew/bin/yt-dlp",
      "/usr/local/bin/yt-dlp",
      path.join(os.homedir(), ".local/bin/yt-dlp")
    ]) {
      if (await exists(candidate)) return candidate;
    }
    return undefined;
  }

  /** Downloads one public video (no account cookies are used). */
  async download(url: string, outDir: string): Promise<{ video: string; caption: string }> {
    const ytDlp = await this.ytDlp();
    if (!ytDlp) {
      throw new Error(
        "yt-dlp is not installed (brew install yt-dlp). Or save the video into Content/Inbox/ in Obsidian."
      );
    }
    await fs.mkdir(outDir, { recursive: true });
    await run(
      ytDlp,
      [
        "--no-playlist",
        "-f",
        "mp4/best[ext=mp4]/best",
        "--max-filesize",
        "200M",
        "--write-info-json",
        "-o",
        "video.%(ext)s",
        url
      ],
      300_000,
      outDir
    );
    const files = await fs.readdir(outDir);
    const video = files.find((file) => /^video\.(mp4|mov|m4v|webm)$/i.test(file));
    if (!video) throw new Error("Download finished without a video file.");
    let caption = "";
    const infoFile = files.find((file) => file.endsWith(".info.json"));
    if (infoFile) {
      try {
        const info = JSON.parse(await fs.readFile(path.join(outDir, infoFile), "utf8")) as {
          description?: string;
          title?: string;
          uploader?: string;
        };
        caption = [info.uploader ? `@${info.uploader}` : "", info.title ?? "", info.description ?? ""]
          .filter(Boolean)
          .join("\n")
          .slice(0, 3000);
      } catch {
        caption = "";
      }
    }
    return { video: path.join(outDir, video), caption };
  }
}
