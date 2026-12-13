/**
 * Entry point for launchd (runs while the Zaru window may be closed):
 *   ELECTRON_RUN_AS_NODE=1 <Electron> dist-electron/night/runNight.js [<userData>] [--morning|--evening]
 * Night shift (default): reads settings from Zaru's state file (read only), runs the queue,
 * writes reports to the Vault and a run summary to <userData>/night for the morning brief.
 * --morning: builds the morning brief and sends it to the paired Telegram chat.
 * --evening: sends the evening question; Zaru's bot takes the answer as the evening review.
 * --weekly: sends the weekly question (on the set weekday); the answer becomes next week's goals.
 * --reminders: every minute while Zaru is closed, rings due reminders in Telegram (voice + buttons).
 */
import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defaultSettings, type AppSettings, type CalendarEvent, type Conversation } from "@zaru/shared";
import { resolveClaudeBinary } from "../services/providers/claudeCodeProvider.js";
import { JarvisVault, dayKey, weekKey } from "../services/jarvis/jarvisVault.js";
import { nightReportText, runNightShift } from "../services/jarvis/nightShift.js";
import { composeMorningBrief, morningDelivered } from "../services/jarvis/morningBrief.js";
import { composeEveningPrompt, eveningDone, markEveningAsked } from "../services/jarvis/eveningReview.js";
import { composeWeeklyPrompt, markWeeklyAsked, weeklyDone } from "../services/jarvis/weeklyReview.js";
import { MORNING_AGENT_LABEL, nightScheduleInstalled } from "../services/jarvis/nightSchedule.js";
import { listTodayCalendarEvents } from "../services/calendarService.js";
import { AgentRegistry } from "../services/agents/agentRegistry.js";
import { agentAwareNightTask } from "../services/agents/agentCommands.js";
import { EngineHub } from "../services/engines/hub.js";
import { SkillLibrary } from "../services/skills/skillLibrary.js";
import { readSecret } from "../services/telegram/keychain.js";
import { TelegramApi } from "../services/telegram/telegramApi.js";
import { ReminderBook, appAlive, applyReminderTap, ringText } from "../services/jarvis/reminders.js";
import { syncCalendarReminders } from "../services/jarvis/calendarReminders.js";
import { SpeechService } from "../services/speechService.js";
import { ProjectArchive } from "../services/projects/projectArchive.js";
import { refreshProjects } from "../services/projects/projectService.js";
import { catchUpAutoMemory } from "../services/jarvis/autoMemory.js";
import { renderVoiceNote } from "../services/voiceNote.js";

const args = process.argv.slice(2);
const mode = args.includes("--morning")
  ? "morning"
  : args.includes("--evening")
    ? "evening"
    : args.includes("--weekly")
      ? "weekly"
      : args.includes("--reminders")
        ? "reminders"
        : "night";
const userData =
  args.find((arg) => !arg.startsWith("--")) ??
  path.join(os.homedir(), "Library", "Application Support", "@zaru", "desktop");
const workRoot = path.join(userData, "night");
/** Calendar access may wait on a macOS prompt; the brief goes out without it after this. */
const CALENDAR_TIMEOUT_MS = 20_000;

async function readSettings(): Promise<AppSettings> {
  const raw = await fs.readFile(path.join(userData, "database", "zaru-state.json"), "utf8");
  return { ...defaultSettings, ...(JSON.parse(raw) as { settings?: Partial<AppSettings> }).settings };
}

function vaultRoot(settings: AppSettings): string {
  return path.join(settings.brainVaultPath ?? path.join(userData, "Zaru Brain"), settings.brainManagedFolder);
}

/** Sends a message to the paired Telegram chat: Zaru itself may be closed. */
async function tellTelegram(
  settings: AppSettings,
  text: string | undefined,
  options: { silent?: boolean } = {}
): Promise<boolean> {
  if (!text || !settings.telegramNotify || !settings.telegramChatId) return false;
  const token = await readSecret("TELEGRAM_BOT_TOKEN");
  if (!token) return false;
  return new TelegramApi(token)
    .sendText(settings.telegramChatId, text, undefined, options)
    .then(() => true)
    .catch((error: unknown) => {
      console.error(`Telegram message failed: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    });
}

async function nightShift(settings: AppSettings): Promise<number> {
  const claudeBinary = resolveClaudeBinary();
  if (!claudeBinary) {
    console.error("Night shift: Claude Code CLI not found.");
    return 2;
  }
  const root = vaultRoot(settings);
  const hub = new EngineHub(async () => root, undefined, new SkillLibrary(path.join(userData, "skills", "vendor")));
  const run = await runNightShift({
    vault: new JarvisVault(root),
    workRoot,
    claudeBinary,
    model: settings.claudeCodeModel,
    // "@builder: …" tasks go to that agent.
    runTask: agentAwareNightTask({
      registry: new AgentRegistry(root),
      workRoot: path.join(userData, "agents"),
      approvedRoots: settings.codexRoots,
      hub
    }),
    limits: {
      maxTasks: settings.nightMaxTasks,
      maxTurns: settings.nightMaxTurns,
      taskTimeoutMs: settings.nightTaskTimeoutMin * 60_000
    }
  });
  const done = run.results.filter((result) => result.status === "done").length;
  console.log(
    `${new Date().toISOString()} night shift: ${done}/${run.results.length} done, ` +
      `${run.skipped} left for tomorrow, ~$${run.totalCostUsd.toFixed(3)} credit`
  );
  // Project cards: only folders that changed since last night cost a model call.
  const projects = await refreshProjects({ archive: new ProjectArchive(root), hub, workRoot: path.join(userData, "content") }).catch(
    (error: unknown) => {
      console.error(`Projects refresh failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  );
  if (projects.length) console.log(`${new Date().toISOString()} projects: ${projects.length} updated.`);
  // Auto-memory for yesterday (and any missed day): the morning brief lists what was kept.
  if (settings.autoMemory) {
    const remembered = await catchUpAutoMemory({
      conversations: async () =>
        (JSON.parse(await fs.readFile(path.join(userData, "database", "zaru-state.json"), "utf8")) as { conversations?: Conversation[] })
          .conversations ?? [],
      hub,
      archive: new ProjectArchive(root),
      managedRoot: root,
      workRoot,
      scratch: path.join(userData, "content", "automemory")
    }).catch((error: unknown) => {
      console.error(`Auto-memory failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });
    const kept = remembered.reduce((sum, report) => sum + report.saved.length, 0);
    if (remembered.length) console.log(`${new Date().toISOString()} auto-memory: ${remembered.map((r) => r.day).join(", ")}, ${kept} kept.`);
  }
  const projectLines = projects.length
    ? `\n\n📁 Проекты:\n${projects.map((item) => `- ${item.name}: ${item.news}`).join("\n")}`
    : "";
  // With a morning brief on the way, the night report arrives without a sound.
  const silent = await nightScheduleInstalled(MORNING_AGENT_LABEL);
  const report = nightReportText(run);
  await tellTelegram(settings, report || projectLines ? `${report ?? ""}${projectLines}`.trim() : undefined, { silent });
  return 0;
}

async function morningBrief(settings: AppSettings): Promise<number> {
  const now = new Date();
  const hour = now.getHours();
  // launchd catches up on wake: a brief that would arrive in the afternoon is skipped.
  if (hour < 4 || hour >= 13) {
    console.log(`${now.toISOString()} morning brief: skipped, it is ${hour}:00.`);
    return 0;
  }
  if (!settings.telegramChatId) {
    console.log(`${now.toISOString()} morning brief: no Telegram chat paired.`);
    return 0;
  }
  if (await morningDelivered(workRoot, dayKey(now))) {
    console.log(`${now.toISOString()} morning brief: already delivered today.`);
    return 0;
  }
  const events = await Promise.race<CalendarEvent[] | undefined>([
    listTodayCalendarEvents().catch(() => undefined),
    new Promise((resolve) => setTimeout(() => resolve(undefined), CALENDAR_TIMEOUT_MS).unref())
  ]);
  const text = await composeMorningBrief({ vault: new JarvisVault(vaultRoot(settings)), workRoot, now, events });
  const sent = await tellTelegram(settings, `☀️ ${text}`);
  console.log(`${new Date().toISOString()} morning brief: ${sent ? "sent" : "not sent"} (calendar ${events ? "read" : "skipped"}).`);
  return 0;
}

async function eveningReview(settings: AppSettings): Promise<number> {
  const now = new Date();
  const hour = now.getHours();
  // launchd catches up on wake: no evening question after midnight or before the afternoon.
  if (hour < 16) {
    console.log(`${now.toISOString()} evening review: skipped, it is ${hour}:00.`);
    return 0;
  }
  if (!settings.telegramChatId) {
    console.log(`${now.toISOString()} evening review: no Telegram chat paired.`);
    return 0;
  }
  if (await eveningDone(workRoot, dayKey(now))) {
    console.log(`${now.toISOString()} evening review: already done today.`);
    return 0;
  }
  const text = await composeEveningPrompt({ vault: new JarvisVault(vaultRoot(settings)), workRoot, now });
  const sent = await tellTelegram(settings, `🌆 ${text}\n\nОтветь сюда текстом или голосом.`);
  if (sent) await markEveningAsked(workRoot, now);
  console.log(`${new Date().toISOString()} evening review: ${sent ? "asked" : "not sent"}.`);
  return 0;
}

async function weeklyReview(settings: AppSettings): Promise<number> {
  const now = new Date();
  // launchd catches up on wake: only on the set weekday, from noon on.
  if (now.getDay() !== settings.weeklyReviewWeekday || now.getHours() < 12) {
    console.log(`${now.toISOString()} weekly review: skipped, wrong day or too early.`);
    return 0;
  }
  if (!settings.telegramChatId) {
    console.log(`${now.toISOString()} weekly review: no Telegram chat paired.`);
    return 0;
  }
  if (await weeklyDone(workRoot, weekKey(now))) {
    console.log(`${now.toISOString()} weekly review: already done this week.`);
    return 0;
  }
  const { text, week } = await composeWeeklyPrompt({ vault: new JarvisVault(vaultRoot(settings)), workRoot, now });
  const sent = await tellTelegram(settings, `🗓 ${text}\n\nОтветь сюда текстом или голосом.`);
  if (sent) await markWeeklyAsked(workRoot, week, now);
  console.log(`${new Date().toISOString()} weekly review: ${sent ? "asked" : "not sent"}.`);
  return 0;
}

/** The TTS worker script: next to dist-electron in development, in Resources/native in the packaged app. */
function ttsScript(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../../native/tts/tts_server.py"),
    path.resolve(here, "../../../native/tts/tts_server.py")
  ];
  return candidates.find((file) => existsSync(file)) ?? candidates[0]!;
}

/**
 * Rings due reminders while Zaru is closed. When Zaru runs (fresh heartbeat) it does this itself.
 * Quiet when there is nothing to do: launchd starts this every minute.
 */
async function reminders(settings: AppSettings): Promise<number> {
  const now = new Date();
  if (await appAlive(workRoot, now)) return 0;
  const book = new ReminderBook(workRoot);
  const added = await syncCalendarReminders({
    book,
    workRoot,
    enabled: settings.calendarReminders,
    minutes: settings.calendarReminderMinutes,
    now,
    read: () =>
      Promise.race<CalendarEvent[] | undefined>([
        listTodayCalendarEvents().catch(() => undefined),
        new Promise((resolve) => setTimeout(() => resolve(undefined), CALENDAR_TIMEOUT_MS).unref())
      ])
  });
  if (added) console.log(`${now.toISOString()} reminders: ${added} from the calendar.`);
  if (!(await book.active()).length || !settings.telegramChatId) return 0;
  const token = await readSecret("TELEGRAM_BOT_TOKEN");
  if (!token) return 0;
  const api = new TelegramApi(token);
  const chatId = settings.telegramChatId;

  // «Принял» / «+10 мин» tapped while Zaru is closed. Offset 0 reads without confirming,
  // so Zaru still gets every message when it starts; each tap is applied only once.
  const updates = await api.getUpdates(0, 0).catch(() => []);
  for (const update of updates) {
    const query = update.callback_query;
    const match = /^([kz]):([a-f0-9]{6,20})$/.exec(query?.data ?? "");
    if (!query || !match || query.from.id !== chatId) continue;
    const answer = await applyReminderTap(
      book,
      { callbackId: query.id, reminderId: match[2]!, action: match[1] === "k" ? "done" : "snooze" },
      now
    );
    if (answer === "Уже учтено") continue;
    await api.answerCallback(query.id, answer).catch(() => undefined);
    if (query.message) await api.clearButtons(chatId, query.message.message_id).catch(() => undefined);
    console.log(`${now.toISOString()} reminders: ${answer} (${match[2]}).`);
  }

  const due = await book.due(now);
  if (!due.length) return 0;
  const speech = new SpeechService({
    python: path.join(userData, "tts-venv", "bin", "python"),
    script: ttsScript(),
    modelsDir: path.join(userData, "models", "tts"),
    kokoroDir: path.join(userData, "models", "kokoro"),
    voskDir: path.join(userData, "models", "vosk"),
    tempDir: path.join(userData, "voice-temp")
  });
  try {
    for (const reminder of due) {
      const text = ringText(reminder, now);
      const buttons = [[
        { text: "✅ Принял", callback_data: `k:${reminder.id}` },
        { text: "⏰ +10 мин", callback_data: `z:${reminder.id}` }
      ]];
      const voice = await renderVoiceNote(speech, settings, text.replace(/^⏰\s*/, "")).catch(() => undefined);
      const sent = await (voice
        ? api.sendVoice(chatId, voice, { caption: text, buttons }).catch(() => api.sendText(chatId, text, buttons))
        : api.sendText(chatId, text, buttons)
      )
        .then(() => true)
        .catch((error: unknown) => {
          console.error(`Reminder failed: ${error instanceof Error ? error.message : String(error)}`);
          return false;
        });
      if (voice) await fs.rm(voice, { force: true });
      if (sent) await book.rang(reminder.id, now);
      console.log(`${now.toISOString()} reminders: ${sent ? "rang" : "not sent"} «${reminder.text}» (${voice ? "voice" : "text"}).`);
    }
  } finally {
    speech.shutdown();
  }
  return 0;
}

async function main(): Promise<number> {
  const settings = await readSettings();
  if (mode === "morning") return morningBrief(settings);
  if (mode === "evening") return eveningReview(settings);
  if (mode === "weekly") return weeklyReview(settings);
  if (mode === "reminders") return reminders(settings);
  return nightShift(settings);
}

main().then(
  (code) => process.exit(code),
  async (error: unknown) => {
    const what = {
      morning: "Утренний бриф",
      evening: "Вечерний разбор",
      weekly: "Недельный разбор",
      reminders: "Напоминания",
      night: "Ночная смена"
    }[mode];
    console.error(`${new Date().toISOString()} ${what} failed:`, error);
    const message = error instanceof Error ? error.message : String(error);
    // Reminders run every minute: a failure is logged, not sent to Telegram each time.
    if (mode === "reminders") process.exit(1);
    await readSettings()
      .then((settings) => tellTelegram(settings, `⚠️ ${what}: не получилось — ${message.slice(0, 500)}`))
      .catch(() => undefined);
    process.exit(1);
  }
);
