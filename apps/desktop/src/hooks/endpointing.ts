export type EndpointDecision = "continue" | "send" | "cancel";

export interface EndpointerOptions {
  /** Silence after speech that ends the command. */
  pauseMs: number;
  /** Give up if no speech starts within this time (follow-up listening). */
  waitForSpeechMs: number;
  /** Hard cap on one recording. */
  maxMs: number;
  /** Ambient noise is measured during the first moments of the recording. */
  calibrationMs?: number;
  minThreshold?: number;
}

/** Extra patience while a command is still short: people pause most right after starting. */
const SHORT_SPEECH_MS = 1_500;
const SHORT_SPEECH_BONUS_MS = 1_200;
/** Two loud frames in a row count as voice, so a click does not. */
const LOUD_FRAMES_FOR_SPEECH = 2;
/** At least this much voice before a recording is worth sending (a cough or a word fragment is not). */
const MIN_VOICED_MS = 300;

/**
 * Decides when a hands-free voice command is finished from microphone loudness (RMS)
 * sampled every ~100 ms: it sends after a pause, but tolerates thinking pauses.
 */
export class SpeechEndpointer {
  private readonly calibrationMs: number;
  private readonly minThreshold: number;
  private noise: number[] = [];
  private threshold: number;
  private loudFrames = 0;
  private heardSpeech = false;
  private voicedMs = 0;
  private lastLoudAt = 0;
  private lastSampleAt: number;

  constructor(
    private readonly options: EndpointerOptions,
    private readonly startedAt: number
  ) {
    this.calibrationMs = options.calibrationMs ?? 400;
    this.minThreshold = options.minThreshold ?? 0.015;
    this.threshold = this.minThreshold;
    this.lastSampleAt = startedAt;
  }

  get speechDetected(): boolean {
    return this.heardSpeech;
  }

  update(rms: number, now: number): EndpointDecision {
    const elapsed = now - this.startedAt;
    const frameMs = Math.max(0, now - this.lastSampleAt);
    this.lastSampleAt = now;

    if (elapsed < this.calibrationMs && rms < this.minThreshold * 4) {
      this.noise.push(rms);
      return "continue";
    }
    if (this.noise.length) {
      const average = this.noise.reduce((sum, value) => sum + value, 0) / this.noise.length;
      this.threshold = Math.max(this.minThreshold, average * 2.5);
      this.noise = [];
    }

    if (rms > this.threshold) {
      this.loudFrames += 1;
      if (this.loudFrames >= LOUD_FRAMES_FOR_SPEECH) {
        this.lastLoudAt = now;
        this.voicedMs += frameMs;
        if (this.voicedMs >= MIN_VOICED_MS) this.heardSpeech = true;
      }
    } else {
      this.loudFrames = 0;
    }

    if (elapsed >= this.options.maxMs) return this.heardSpeech ? "send" : "cancel";
    if (!this.heardSpeech) {
      return elapsed >= this.options.waitForSpeechMs ? "cancel" : "continue";
    }
    const allowedPause =
      this.options.pauseMs + (this.voicedMs < SHORT_SPEECH_MS ? SHORT_SPEECH_BONUS_MS : 0);
    return now - this.lastLoudAt >= allowedPause ? "send" : "continue";
  }
}

export function rms(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / Math.max(1, samples.length));
}
