import { execFile } from "node:child_process";
import { accessSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";

/**
 * Objective measurements of a reference video, so a style skill is built on
 * numbers (cut rhythm, speech pace, hook density) and not only on impressions.
 */
export interface VideoMetrics {
  duration: number;
  width: number;
  height: number;
  format: "short" | "long";
  cuts: number;
  cutsPerMinute: number;
  medianShotSec: number;
  meanShotSec: number;
  /** Cuts per minute in the first 30 s (the hook) vs. the rest. */
  hookCutsPerMinute: number;
  bodyCutsPerMinute: number;
  words: number;
  wordsPerMinute: number;
}

export interface TranscriptLine {
  start: number;
  text: string;
}

function run(command: string, args: string[], timeoutMs = 600_000): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) =>
    execFile(command, args, { timeout: timeoutMs, maxBuffer: 64_000_000 }, (error, stdout, stderr) =>
      error ? reject(new Error((stderr || error.message).split("\n").slice(-3).join(" "))) : resolve({ stdout, stderr })
    )
  );
}

export function ffmpegBinary(): string {
  return ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg"].find((candidate) => {
    try {
      accessSync(candidate);
      return true;
    } catch {
      return false;
    }
  }) ?? "ffmpeg";
}

/** Shot boundaries from ffmpeg's scene-change score. */
export async function detectCuts(video: string, threshold = 0.3): Promise<number[]> {
  const { stderr } = await run(ffmpegBinary(), [
    "-hide_banner",
    "-i",
    video,
    "-vf",
    `scale=320:-2,select='gt(scene,${threshold})',showinfo`,
    "-an",
    "-f",
    "null",
    "-"
  ]);
  return [...stderr.matchAll(/pts_time:([\d.]+)/g)].map((match) => Number(match[1]));
}

/** YouTube auto-captions repeat each line as it scrolls; keep each new phrase once. */
export function parseVtt(vtt: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  let start = 0;
  let last = "";
  for (const raw of vtt.split("\n")) {
    const time = raw.match(/^(\d{2}):(\d{2}):(\d{2})\.(\d{3}) -->/);
    if (time) {
      start = Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) + Number(time[4]) / 1000;
      continue;
    }
    const text = raw
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/\[(music|applause|laughter)\]/gi, "")
      .trim();
    if (!text || /^(WEBVTT|Kind:|Language:|NOTE)/.test(text) || text === last) continue;
    if (last && text.startsWith(last)) {
      const extra = text.slice(last.length).trim();
      if (extra) lines.push({ start, text: extra });
    } else if (!last.endsWith(text)) {
      lines.push({ start, text });
    }
    last = text;
  }
  return lines;
}

export function transcriptText(lines: TranscriptLine[], bucketSec = 15): string {
  const buckets = new Map<number, string[]>();
  for (const line of lines) {
    const key = Math.floor(line.start / bucketSec) * bucketSec;
    buckets.set(key, [...(buckets.get(key) ?? []), line.text]);
  }
  return [...buckets.entries()]
    .map(([second, texts]) => `[${clock(second)}] ${texts.join(" ")}`)
    .join("\n");
}

export function clock(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}

export function computeMetrics(input: {
  duration: number;
  width: number;
  height: number;
  cuts: number[];
  transcript: TranscriptLine[];
}): VideoMetrics {
  const { duration, cuts } = input;
  const boundaries = [0, ...cuts.filter((cut) => cut > 0.2 && cut < duration - 0.2), duration];
  const shots = boundaries.slice(1).map((end, index) => end - boundaries[index]!).filter((length) => length > 0.05);
  const sorted = [...shots].sort((a, b) => a - b);
  const hookWindow = Math.min(30, duration);
  const hookCuts = cuts.filter((cut) => cut < hookWindow).length;
  const bodyCuts = cuts.length - hookCuts;
  const words = input.transcript.reduce((sum, line) => sum + line.text.split(/\s+/).filter(Boolean).length, 0);
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    duration: round(duration),
    width: input.width,
    height: input.height,
    format: duration <= 75 && input.height > input.width ? "short" : "long",
    cuts: cuts.length,
    cutsPerMinute: round((cuts.length / duration) * 60),
    medianShotSec: round(sorted[Math.floor(sorted.length / 2)] ?? duration),
    meanShotSec: round(shots.reduce((sum, value) => sum + value, 0) / Math.max(1, shots.length)),
    hookCutsPerMinute: round((hookCuts / hookWindow) * 60),
    bodyCutsPerMinute: round(duration > hookWindow ? (bodyCuts / (duration - hookWindow)) * 60 : 0),
    words,
    wordsPerMinute: round((words / duration) * 60)
  };
}

/** Frames at given timestamps (seconds) as small JPEGs named with their time. */
export async function framesAt(video: string, outDir: string, times: number[]): Promise<string[]> {
  await fs.mkdir(outDir, { recursive: true });
  const files: string[] = [];
  for (const time of times) {
    const file = path.join(outDir, `t${String(Math.round(time * 10)).padStart(6, "0")}_${clock(time).replace(":", "m")}s.jpg`);
    await run(ffmpegBinary(), [
      "-hide_banner",
      "-loglevel",
      "error",
      "-ss",
      time.toFixed(2),
      "-i",
      video,
      "-frames:v",
      "1",
      "-vf",
      "scale='if(gt(iw,ih),640,-2)':'if(gt(iw,ih),-2,640)'",
      "-q:v",
      "4",
      "-y",
      file
    ]);
    files.push(file);
  }
  return files;
}

/** Sampling plan: dense on the hook (first 30–45 s), even across the rest. */
export function samplingPlan(duration: number, format: "short" | "long"): { hook: number[]; body: number[] } {
  if (format === "short") {
    const step = Math.max(1.5, duration / 36);
    const all: number[] = [];
    for (let t = 0.5; t < duration - 0.3; t += step) all.push(Math.round(t * 10) / 10);
    return { hook: all.filter((t) => t < 5), body: all.filter((t) => t >= 5) };
  }
  const hook: number[] = [];
  for (let t = 0.5; t < Math.min(45, duration); t += 2.5) hook.push(Math.round(t * 10) / 10);
  const body: number[] = [];
  const step = Math.max(10, (duration - 45) / 48);
  for (let t = 45; t < duration - 1; t += step) body.push(Math.round(t));
  return { hook, body };
}
