import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Two layers of backup for the Obsidian vault:
 * - a local history: a git repository kept outside the vault (the vault itself is never touched),
 *   so any note can be brought back after a bad edit or a deletion;
 * - a daily zip in iCloud Drive, so the vault survives losing the Mac.
 * Zaru never reads the notes here, it only copies them.
 */

export const CLOUD_FOLDER = "Zaru Backups";
export const KEEP_DAYS = 7;
export const KEEP_WEEKS = 4;
const ZIP_RE = /^Second Brain (\d{4}-\d{2}-\d{2})\.zip$/;
const GIT = "/usr/bin/git";

export interface BackupDeps {
  vault: string;
  /** git dir of the local history, e.g. <userData>/backups/vault.git */
  gitDir: string;
  /** where daily zips go; iCloud Drive by default */
  cloudDir: string;
  /** scratch folder on the same volume as cloudDir */
  tmpDir: string;
  now?: Date;
}

export interface SnapshotResult {
  changed: number;
  commit?: string;
}

export interface CloudResult {
  file?: string;
  skipped?: boolean;
  removed: string[];
}

export interface BackupState {
  lastSnapshot?: string;
  snapshots: number;
  lastCloud?: string;
  cloudCopies: number;
  cloudDir: string;
  cloudAvailable: boolean;
}

export function defaultCloudDir(): string {
  return path.join(os.homedir(), "Library", "Mobile Documents", "com~apple~CloudDocs", CLOUD_FOLDER);
}

export function iCloudDrive(): string {
  return path.dirname(defaultCloudDir());
}

function localDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function run(command: string, args: string[], timeout = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { timeout, maxBuffer: 20_000_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(String(stderr || error.message).trim().slice(0, 400)));
      else resolve(String(stdout));
    });
  });
}

function git(deps: BackupDeps, args: string[]): Promise<string> {
  return run(GIT, [
    `--git-dir=${deps.gitDir}`,
    `--work-tree=${deps.vault}`,
    "-c", "core.quotepath=false",
    "-c", "core.precomposeunicode=true",
    "-c", "core.autocrlf=false",
    "-c", "user.name=Zaru",
    "-c", "user.email=zaru@localhost",
    "-c", "commit.gpgsign=false",
    ...args
  ]);
}

async function exists(file: string): Promise<boolean> {
  return fs.access(file).then(() => true, () => false);
}

async function ensureRepo(deps: BackupDeps): Promise<void> {
  if (await exists(path.join(deps.gitDir, "HEAD"))) return;
  await fs.mkdir(deps.gitDir, { recursive: true });
  await git(deps, ["init", "-q"]);
  await fs.mkdir(path.join(deps.gitDir, "info"), { recursive: true });
  await fs.writeFile(
    path.join(deps.gitDir, "info", "exclude"),
    [".DS_Store", ".obsidian/workspace*.json", ".obsidian/cache", ".git/", ""].join("\n"),
    "utf8"
  );
}

/** Records the vault as it is now; does nothing when nothing changed. */
export async function snapshot(deps: BackupDeps): Promise<SnapshotResult> {
  if (!(await exists(deps.vault))) throw new Error(`Хранилище не найдено: ${deps.vault}`);
  await ensureRepo(deps);
  await git(deps, ["add", "-A"]);
  const names = (await git(deps, ["diff", "--cached", "--name-only"])).split("\n").filter(Boolean);
  if (!names.length) return { changed: 0 };
  const when = (deps.now ?? new Date()).toISOString();
  await git(deps, ["commit", "-q", "--no-verify", "-m", `Снимок ${when}`]);
  const commit = (await git(deps, ["rev-parse", "--short", "HEAD"])).trim();
  return { changed: names.length, commit };
}

/** Which daily zips to keep: the last KEEP_DAYS days, plus the newest of each of the KEEP_WEEKS weeks before. */
export function keepDays(days: string[], keep = KEEP_DAYS, weeks = KEEP_WEEKS): Set<string> {
  const sorted = [...new Set(days)].sort().reverse();
  const kept = new Set(sorted.slice(0, keep));
  const weekOf = (day: string) => {
    const date = new Date(`${day}T12:00:00Z`);
    const monday = new Date(date);
    monday.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return monday.toISOString().slice(0, 10);
  };
  const recentWeeks = new Set(sorted.slice(0, keep).map(weekOf));
  const seenWeeks = new Set<string>();
  for (const day of sorted.slice(keep)) {
    const week = weekOf(day);
    if (recentWeeks.has(week) || seenWeeks.has(week)) continue;
    if (seenWeeks.size >= weeks) break;
    seenWeeks.add(week);
    kept.add(day);
  }
  return kept;
}

async function cloudZips(cloudDir: string): Promise<string[]> {
  const names = await fs.readdir(cloudDir).catch(() => [] as string[]);
  return names.filter((name) => ZIP_RE.test(name)).sort();
}

/** Puts today's zip of the vault into the cloud folder (once a day) and prunes old ones. */
export async function cloudCopy(deps: BackupDeps, options: { force?: boolean } = {}): Promise<CloudResult> {
  if (!(await exists(path.dirname(deps.cloudDir)))) {
    throw new Error("iCloud Drive не найден: включи его в Системных настройках → Apple ID → iCloud → iCloud Drive.");
  }
  await fs.mkdir(deps.cloudDir, { recursive: true });
  const day = localDay(deps.now ?? new Date());
  const name = `Second Brain ${day}.zip`;
  const target = path.join(deps.cloudDir, name);
  let file: string | undefined;
  if (options.force || !(await exists(target))) {
    await fs.mkdir(deps.tmpDir, { recursive: true });
    const tmp = path.join(deps.tmpDir, `${name}.part`);
    await fs.rm(tmp, { force: true });
    await run("/usr/bin/ditto", ["-c", "-k", "--norsrc", "--noextattr", "--noacl", "--keepParent", deps.vault, tmp], 600_000);
    // Rename so iCloud never uploads a half-written archive.
    await fs.rename(tmp, target).catch(async (error: NodeJS.ErrnoException) => {
      if (error.code !== "EXDEV") throw error;
      await fs.copyFile(tmp, `${target}.part`);
      await fs.rename(`${target}.part`, target);
      await fs.rm(tmp, { force: true });
    });
    file = target;
  }
  const zips = await cloudZips(deps.cloudDir);
  const keep = keepDays(zips.map((zip) => ZIP_RE.exec(zip)![1]!));
  const removed: string[] = [];
  for (const zip of zips) {
    if (keep.has(ZIP_RE.exec(zip)![1]!)) continue;
    await fs.rm(path.join(deps.cloudDir, zip), { force: true });
    removed.push(zip);
  }
  return file ? { file, removed } : { skipped: true, removed };
}

export async function backupState(deps: BackupDeps): Promise<BackupState> {
  const state: BackupState = {
    snapshots: 0,
    cloudCopies: 0,
    cloudDir: deps.cloudDir,
    cloudAvailable: await exists(path.dirname(deps.cloudDir))
  };
  if (await exists(path.join(deps.gitDir, "HEAD"))) {
    const last = (await git(deps, ["log", "-1", "--format=%cI"]).catch(() => "")).trim();
    if (last) {
      state.lastSnapshot = last;
      state.snapshots = Number((await git(deps, ["rev-list", "--count", "HEAD"])).trim()) || 0;
    }
  }
  const zips = await cloudZips(deps.cloudDir);
  state.cloudCopies = zips.length;
  const newest = zips.at(-1);
  if (newest) state.lastCloud = ZIP_RE.exec(newest)![1]!;
  return state;
}

/** True when the last local snapshot is older than `hours` (or there is none). */
export async function snapshotDue(deps: BackupDeps, hours: number): Promise<boolean> {
  const state = await backupState(deps);
  if (!state.lastSnapshot) return true;
  return (deps.now ?? new Date()).getTime() - new Date(state.lastSnapshot).getTime() >= hours * 3_600_000;
}

export function cloudDue(state: BackupState, now = new Date()): boolean {
  return state.lastCloud !== localDay(now);
}

// ---- restore ------------------------------------------------------------------------------

export interface FileVersion {
  commit: string;
  date: string;
}

/** Versions of one vault file (path relative to the vault), newest first. */
export async function fileVersions(deps: BackupDeps, rel: string, limit = 20): Promise<FileVersion[]> {
  if (!(await exists(path.join(deps.gitDir, "HEAD")))) return [];
  const out = await git(deps, ["log", `-${limit}`, "--format=%h %cI", "--", rel]).catch(() => "");
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [commit, date] = line.split(" ");
      return { commit: commit!, date: date! };
    });
}

/** Finds vault files in the history whose path contains `query` (case-insensitive), deleted ones included. */
export async function findInHistory(deps: BackupDeps, query: string, limit = 10): Promise<string[]> {
  if (!(await exists(path.join(deps.gitDir, "HEAD")))) return [];
  const out = await git(deps, ["log", "--all", "--name-only", "--format="]).catch(() => "");
  const needle = query.toLowerCase().normalize("NFC");
  const seen = new Set<string>();
  for (const line of out.split("\n")) {
    const rel = line.trim().normalize("NFC");
    if (!rel || seen.has(rel)) continue;
    if (rel.toLowerCase().includes(needle)) seen.add(rel);
    if (seen.size >= limit) break;
  }
  return [...seen];
}

/**
 * Brings a file back as it was in `commit` (or in the newest snapshot that has it).
 * The current version, if any, is first recorded in a snapshot, so a restore can itself be undone.
 */
export async function restoreFile(deps: BackupDeps, rel: string, commit?: string): Promise<{ commit: string }> {
  const clean = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, "");
  if (path.isAbsolute(clean) || clean.startsWith("..")) throw new Error("Путь должен быть внутри хранилища.");
  await snapshot(deps);
  let from = commit;
  if (!from) {
    // Newest commit where the file existed: for a deleted file that is the parent of the deleting commit.
    const versions = (await git(deps, ["log", "--format=%h", "--", clean])).split("\n").filter(Boolean);
    for (const candidate of versions) {
      const ok = await git(deps, ["cat-file", "-e", `${candidate}:${clean}`]).then(() => true, () => false);
      if (ok) {
        from = candidate;
        break;
      }
      const parent = `${candidate}^`;
      if (await git(deps, ["cat-file", "-e", `${parent}:${clean}`]).then(() => true, () => false)) {
        from = (await git(deps, ["rev-parse", "--short", parent])).trim();
        break;
      }
    }
  }
  if (!from) throw new Error(`В истории нет файла «${clean}».`);
  const content = await new Promise<Buffer>((resolve, reject) => {
    execFile(
      GIT,
      [`--git-dir=${deps.gitDir}`, "-c", "core.precomposeunicode=true", "show", `${from}:${clean}`],
      { encoding: "buffer", maxBuffer: 200_000_000, timeout: 60_000 },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    );
  });
  const target = path.join(deps.vault, clean);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
  return { commit: from };
}
