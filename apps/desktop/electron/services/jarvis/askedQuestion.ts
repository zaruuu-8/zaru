import fs from "node:fs/promises";
import path from "node:path";

/**
 * A question sent to Telegram by launchd while Zaru may be closed (the evening or the weekly
 * review). The answer arrives later through the bot inside Zaru; a small file in <userData>/night
 * connects them: `<name>.asked` holds "<key> <iso>", `<name>-<key>.done` marks it answered.
 */
export interface AskedQuestion {
  /** The day or week the question is about. */
  key: string;
  /** When it was asked (ms). */
  at: number;
}

export interface QuestionMarker {
  markAsked(workRoot: string, key: string, now: Date): Promise<void>;
  /** The question still waiting for an answer, if any. */
  awaiting(workRoot: string, now: Date): Promise<AskedQuestion | undefined>;
  markDone(workRoot: string, key: string): Promise<void>;
  isDone(workRoot: string, key: string): Promise<boolean>;
}

/** `windowMs`: an answer later than this is an ordinary message, not the review. */
export function questionMarker(name: string, windowMs: number): QuestionMarker {
  const askedFile = (workRoot: string) => path.join(workRoot, `${name}.asked`);
  const doneFile = (workRoot: string, key: string) => path.join(workRoot, `${name}-${key}.done`);
  const isDone = (workRoot: string, key: string) =>
    fs
      .stat(doneFile(workRoot, key))
      .then(() => true)
      .catch(() => false);
  return {
    async markAsked(workRoot, key, now) {
      await fs.mkdir(workRoot, { recursive: true });
      await fs.writeFile(askedFile(workRoot), `${key} ${now.toISOString()}\n`, "utf8");
    },
    async awaiting(workRoot, now) {
      const raw = await fs.readFile(askedFile(workRoot), "utf8").catch(() => "");
      const [key, iso] = raw.trim().split(" ");
      if (!key || !iso) return undefined;
      const at = Date.parse(iso);
      const age = now.getTime() - at;
      if (!(age >= 0 && age < windowMs)) return undefined;
      if (await isDone(workRoot, key)) return undefined;
      return { key, at };
    },
    async markDone(workRoot, key) {
      await fs.mkdir(workRoot, { recursive: true });
      await fs.writeFile(doneFile(workRoot, key), new Date().toISOString(), "utf8");
      await fs.rm(askedFile(workRoot), { force: true });
    },
    isDone
  };
}
