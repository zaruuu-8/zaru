import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/**
 * A per-user launchd agent that starts the night shift at a fixed hour.
 * If the Mac is asleep at that time, launchd runs it on wake.
 */
export const NIGHT_AGENT_LABEL = "ai.zaru.night-shift";
/** The morning brief agent: same runner with --morning, sends the brief to Telegram. */
export const MORNING_AGENT_LABEL = "ai.zaru.morning-brief";
/** The evening question: same runner with --evening; the answer comes back through the bot. */
export const EVENING_AGENT_LABEL = "ai.zaru.evening-review";
/** The weekly question once a week: same runner with --weekly. */
export const WEEKLY_AGENT_LABEL = "ai.zaru.weekly-review";
/** Rings due reminders while Zaru is closed (every minute). */
export const REMINDERS_AGENT_LABEL = "ai.zaru.reminders";

export interface NightScheduleConfig {
  hour: number;
  minute?: number;
  /** Day of the week, 0 = Sunday (launchd's Weekday); every day when omitted. */
  weekday?: number;
  /** Runs every this many seconds instead of at a time of day. */
  intervalSec?: number;
  /** launchd label; the night shift by default. */
  label?: string;
  /** Extra runner arguments after the userData path. */
  extraArgs?: string[];
  /** Electron binary run as Node (ELECTRON_RUN_AS_NODE=1). */
  electronBinary: string;
  runnerScript: string;
  userData: string;
}

export function agentPlistPath(label = NIGHT_AGENT_LABEL): string {
  return path.join(os.homedir(), "Library", "LaunchAgents", `${label}.plist`);
}

export function buildPlist(config: NightScheduleConfig): string {
  const label = config.label ?? NIGHT_AGENT_LABEL;
  const log = path.join(config.userData, "night", label === NIGHT_AGENT_LABEL ? "night-shift.log" : `${label}.log`);
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)));
  const escape = (value: string) =>
    value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escape(label)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escape(config.electronBinary)}</string>
    <string>${escape(config.runnerScript)}</string>
    <string>${escape(config.userData)}</string>
${(config.extraArgs ?? []).map((arg) => `    <string>${escape(arg)}</string>\n`).join("")}  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>ELECTRON_RUN_AS_NODE</key>
    <string>1</string>
  </dict>
${
    config.intervalSec
      ? `  <key>StartInterval</key>\n  <integer>${Math.max(30, Math.round(config.intervalSec))}</integer>\n`
      : `  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>${clamp(config.hour, 23)}</integer>
    <key>Minute</key>
    <integer>${clamp(config.minute ?? 0, 59)}</integer>
${config.weekday === undefined ? "" : `    <key>Weekday</key>\n    <integer>${clamp(config.weekday, 6)}</integer>\n`}  </dict>
`
  }  <key>StandardOutPath</key>
  <string>${escape(log)}</string>
  <key>StandardErrorPath</key>
  <string>${escape(log)}</string>
  <key>ProcessType</key>
  <string>Background</string>
</dict>
</plist>
`;
}

export async function installNightSchedule(config: NightScheduleConfig): Promise<void> {
  const plist = agentPlistPath(config.label);
  await fs.mkdir(path.dirname(plist), { recursive: true });
  await fs.mkdir(path.join(config.userData, "night"), { recursive: true });
  await uninstallNightSchedule(config.label).catch(() => undefined);
  await fs.writeFile(plist, buildPlist(config), "utf8");
  await launchctl(["bootstrap", `gui/${process.getuid?.() ?? 501}`, plist]);
}

export async function uninstallNightSchedule(label = NIGHT_AGENT_LABEL): Promise<void> {
  const plist = agentPlistPath(label);
  await launchctl(["bootout", `gui/${process.getuid?.() ?? 501}`, plist]).catch(() => undefined);
  await fs.rm(plist, { force: true });
}

export async function nightScheduleInstalled(label = NIGHT_AGENT_LABEL): Promise<boolean> {
  return fs
    .stat(agentPlistPath(label))
    .then(() => true)
    .catch(() => false);
}

function launchctl(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("/bin/launchctl", args, (error, _stdout, stderr) =>
      error ? reject(new Error(stderr.trim() || error.message)) : resolve()
    );
  });
}
