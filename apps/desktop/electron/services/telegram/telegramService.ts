import type { BriefKind, TelegramStatus } from "@zaru/shared";
import type { LocalStore } from "../localStore.js";
import { deleteSecret, readSecret, writeSecret } from "./keychain.js";
import { TelegramApi, isBotToken } from "./telegramApi.js";
import { TelegramBot } from "./telegramBot.js";

const ACCOUNT = "TELEGRAM_BOT_TOKEN";

const BRIEF_KINDS: BriefKind[] = ["morning", "evening", "weekly", "reminders"];

/** Owns the bot's lifecycle: token in the Keychain, start/stop, pairing, pushes from Zaru. */

export class TelegramService {
  private bot: TelegramBot | undefined;
  private hasToken = false;
  private lastError: string | undefined;
  private scheduled: Record<BriefKind, boolean> = { morning: false, evening: false, weekly: false, reminders: false };

  constructor(private readonly store: LocalStore) {}

  async init(): Promise<void> {
    await this.refreshScheduled();
    const token = await readSecret(ACCOUNT);
    this.hasToken = Boolean(token);
    if (token) await this.start(token).catch((error: unknown) => this.remember(error));
  }

  status(): TelegramStatus {
    const settings = this.store.currentSettings();
    const base = this.bot?.status(this.hasToken) ?? { hasToken: this.hasToken, running: false };
    const error = base.error ?? this.lastError;
    return {
      ...base,
      ...(settings.telegramChatName ? { pairedChat: settings.telegramChatName } : {}),
      morningScheduled: this.scheduled.morning,
      eveningScheduled: this.scheduled.evening,
      weeklyScheduled: this.scheduled.weekly,
      remindersScheduled: this.scheduled.reminders,
      ...(error ? { error } : {})
    };
  }

  /** Validates the token with Telegram, saves it to the Keychain and starts the bot. */
  async setToken(raw: string): Promise<TelegramStatus> {
    const token = raw.trim();
    if (!isBotToken(token)) throw new Error("That does not look like a bot token (digits:letters from @BotFather).");
    await new TelegramApi(token).getMe();
    await writeSecret(ACCOUNT, token);
    this.hasToken = true;
    this.stop();
    await this.start(token);
    await this.store.logChannel("Telegram bot connected; token saved in the Keychain.");
    return this.status();
  }

  async disconnect(): Promise<TelegramStatus> {
    this.stop();
    await deleteSecret(ACCOUNT);
    this.hasToken = false;
    this.lastError = undefined;
    await this.store.setTelegramPairing(undefined);
    for (const kind of BRIEF_KINDS) if (this.scheduled[kind]) await this.setBrief(kind, false);
    await this.store.logChannel("Telegram bot disconnected; token removed from the Keychain.");
    return this.status();
  }

  startPairing(): TelegramStatus {
    if (!this.bot?.running) throw new Error("Connect the bot first.");
    this.bot.startPairing();
    return this.status();
  }

  async unpair(): Promise<TelegramStatus> {
    await this.store.setTelegramPairing(undefined);
    await this.store.logChannel("Telegram chat unpaired.");
    return this.status();
  }

  async reconnect(): Promise<TelegramStatus> {
    const token = await readSecret(ACCOUNT);
    if (!token) throw new Error("No bot token saved.");
    this.stop();
    this.lastError = undefined;
    await this.start(token);
    return this.status();
  }

  /** The morning brief / evening and weekly questions arrive in Telegram at the set time, even with Zaru closed. */
  async setBrief(kind: BriefKind, enabled: boolean): Promise<TelegramStatus> {
    if (enabled && !this.store.currentSettings().telegramChatId) throw new Error("Pair your chat first.");
    await this.store.setBriefSchedule(kind, enabled);
    await this.refreshScheduled();
    return this.status();
  }

  private async refreshScheduled(): Promise<void> {
    for (const kind of BRIEF_KINDS) this.scheduled[kind] = await this.store.briefScheduled(kind);
  }

  shutdown(): void {
    this.stop();
  }

  private async start(token: string): Promise<void> {
    const store = this.store;
    const bot = new TelegramBot(token, {
      ask: (text) => store.askFromChannel(text),
      newConversation: () => store.newTelegramConversation(),
      transcribe: (file) => store.transcribeFile(file),
      voiceNote: (text) => store.renderVoiceNote(text),
      approvals: async () => (await store.getMissionControl()).approvals,
      decide: (kind, id, approve) => store.decideApproval(kind, id, approve),
      approvalImages: (item) => store.approvalImages(item),
      revise: async (kind, id, notes) =>
        kind === "draft" ? store.reviseDraft(id, notes) : "Поправить можно только черновик.",
      reminderAction: (id, action, callbackId) => store.reminderAction(id, action, callbackId),
      status: () => store.statusText(),
      pairedChatId: () => store.currentSettings().telegramChatId,
      savePairing: (chat) => store.setTelegramPairing(chat),
      voiceReplies: () => store.currentSettings().telegramVoiceReplies,
      notifyEnabled: () => store.currentSettings().telegramNotify,
      log: (summary, failed) => void store.logChannel(summary, failed)
    });
    await bot.start();
    this.bot = bot;
    this.lastError = undefined;
    store.setNotifier((text) => void bot.notify(text));
    store.setFileSender((files, caption) => bot.sendFiles(files, caption));
    store.setReminderSender((id, text, voice) => bot.ring(id, text, voice));
  }

  private stop(): void {
    this.bot?.stop();
    this.bot = undefined;
    this.store.setNotifier(undefined);
    this.store.setFileSender(undefined);
    this.store.setReminderSender(undefined);
  }

  private remember(error: unknown): void {
    this.lastError = error instanceof Error ? error.message : String(error);
    void this.store.logChannel(`Telegram: ${this.lastError}`, true);
  }
}
