import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { ApprovalItem, ApprovalKind, TelegramStatus } from "@zaru/shared";
import { TelegramApi, TelegramApiError, type FetchLike, type TgCallbackQuery, type TgMessage } from "./telegramApi.js";

/** What the bot needs from Zaru. Everything goes through the same paths as the app's own chat. */
export interface TelegramBotDeps {
  /** Sends text to Zaru's brain in the Telegram conversation and resolves with the reply. */
  ask(text: string): Promise<string>;
  newConversation(): Promise<void>;
  /** Local speech-to-text for a downloaded voice note. */
  transcribe(file: string): Promise<string>;
  /** Renders a reply as an OGG/Opus voice note; undefined when speech is unavailable. */
  voiceNote?(text: string): Promise<string | undefined>;
  approvals(): Promise<ApprovalItem[]>;
  decide(kind: ApprovalKind, id: string, approve: boolean): Promise<string>;
  /** Local image files to show above an approval (a draft's slides); none for most kinds. */
  approvalImages?(item: ApprovalItem): Promise<string[]>;
  /** «Принял» / «+10 мин» under a reminder; resolves with the short answer shown in Telegram. */
  reminderAction?(id: string, action: "done" | "snooze", callbackId: string): Promise<string>;
  /** Starts a new version of a draft with the user's notes; resolves with what to tell them. */
  revise?(kind: ApprovalKind, id: string, notes: string): Promise<string>;
  status(): Promise<string>;
  pairedChatId(): number | undefined;
  savePairing(chat: { id: number; name: string } | undefined): Promise<void>;
  voiceReplies(): boolean;
  notifyEnabled(): boolean;
  log(summary: string, failed?: boolean): void;
}

export interface TelegramBotOptions {
  fetch?: FetchLike;
  /** Long-poll timeout in seconds (tests use 0). */
  pollTimeoutSec?: number;
  /** How often new approvals are checked and pushed. */
  approvalsEveryMs?: number;
  tempDir?: string;
  /** Parts of a long paste or a batch of forwards arriving within this time are joined. */
  mergeMs?: number;
}

/** Telegram splits pastes at 4096 characters; a part this long probably has a continuation. */
const LONG_PART = 3_000;

const PAIR_TTL_MS = 10 * 60_000;
const MAX_PAIR_ATTEMPTS = 5;
const MAX_VOICE_BYTES = 8_000_000;
/** After «Поправить», the next message within this time is taken as the notes. */
const REVISE_WINDOW_MS = 30 * 60_000;

const HELP = [
  "Я Zaru. Пиши или присылай голосовые: всё идёт в мой обычный мозг, как в приложении.",
  "",
  "/approvals: что ждёт твоего решения (✅ / ✖, у черновиков ещё ✏️ Поправить)",
  "/status: коротко, что происходит",
  "/new: новый разговор",
  "",
  "Перешли мне что угодно (например, ответ ChatGPT) — сохраню в Second Brain и разложу по проектам.",
  "«сохрани по проекту X:» и текст — то же, но сразу в проект.",
  "/unpair: отвязать этот чат"
].join("\n");

/**
 * Zaru's Telegram bot. Long polling (no server, no open port), and it answers exactly one
 * private chat: the one paired with a one-time code shown in Zaru's Settings. Every other
 * chat is ignored. Approvals are buttons; nothing publishes or merges without a tap.
 */
export class TelegramBot {
  private readonly api: TelegramApi;
  private controller: AbortController | undefined;
  private offset = 0;
  private username: string | undefined;
  private error: string | undefined;
  private pair: { code: string; expiresAt: number; attempts: number } | undefined;
  /** Short callback ids → approvals (callback_data is capped at 64 bytes; draft paths are longer). */
  private readonly buttons = new Map<string, { kind: ApprovalKind; id: string; title: string }>();
  private readonly announced = new Set<string>();
  /** The draft waiting for the user's notes after a «Поправить» tap. */
  private revising: { kind: ApprovalKind; id: string; title: string; until: number } | undefined;
  private approvalsTimer: NodeJS.Timeout | undefined;
  private queue: Promise<void> = Promise.resolve();
  private readonly pollTimeoutSec: number;
  private readonly tempDir: string;
  private collecting: { chatId: number; parts: string[]; forwarded: boolean; timer: NodeJS.Timeout } | undefined;

  constructor(
    token: string,
    private readonly deps: TelegramBotDeps,
    private readonly options: TelegramBotOptions = {}
  ) {
    this.api = new TelegramApi(token, options.fetch);
    this.pollTimeoutSec = options.pollTimeoutSec ?? 50;
    this.tempDir = options.tempDir ?? os.tmpdir();
  }

  get running(): boolean {
    return Boolean(this.controller && !this.controller.signal.aborted);
  }

  status(hasToken = true): TelegramStatus {
    const pairing = this.pair && this.pair.expiresAt > Date.now() ? this.pair : undefined;
    return {
      hasToken,
      running: this.running,
      ...(this.username ? { botUsername: this.username } : {}),
      ...(pairing
        ? { pairCode: pairing.code, pairExpiresAt: new Date(pairing.expiresAt).toISOString() }
        : {}),
      ...(this.error ? { error: this.error } : {})
    };
  }

  /** Checks the token, drops any old webhook, and starts polling. */
  async start(): Promise<void> {
    if (this.running) return;
    const me = await this.api.getMe();
    this.username = me.username;
    await this.api.deleteWebhook();
    await this.api
      .setCommands([
        { command: "approvals", description: "Что ждёт решения" },
        { command: "status", description: "Что происходит" },
        { command: "new", description: "Новый разговор" },
        { command: "help", description: "Что я умею" }
      ])
      .catch(() => undefined);
    this.error = undefined;
    this.controller = new AbortController();
    // Approvals already waiting are not re-announced on every start.
    for (const item of await this.deps.approvals().catch(() => [])) this.announced.add(key(item));
    void this.loop(this.controller.signal);
    const every = this.options.approvalsEveryMs ?? 60_000;
    if (every > 0) this.approvalsTimer = setInterval(() => void this.pushNewApprovals(), every);
  }

  stop(): void {
    this.controller?.abort();
    this.controller = undefined;
    if (this.approvalsTimer) clearInterval(this.approvalsTimer);
    this.approvalsTimer = undefined;
    if (this.collecting) clearTimeout(this.collecting.timer);
    this.collecting = undefined;
  }

  /** Opens pairing: the code is shown in Settings and sent to the bot as `/pair CODE`. */
  startPairing(): string {
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
    this.pair = { code, expiresAt: Date.now() + PAIR_TTL_MS, attempts: 0 };
    return code;
  }

  /** Sends a message to the paired chat, if there is one and notifications are on. */
  async notify(text: string, force = false): Promise<void> {
    const chatId = this.deps.pairedChatId();
    if (!chatId || !this.running || (!force && !this.deps.notifyEnabled())) return;
    await this.api.sendText(chatId, text).catch((error: unknown) => this.fail(error));
  }

  /** Files for the user (a prepared application): sent even when notifications are off, since they asked for them. */
  async sendFiles(files: string[], caption: string): Promise<void> {
    const chatId = this.deps.pairedChatId();
    if (!chatId || !this.running) return;
    await this.api.sendDocuments(chatId, files, caption).catch((error: unknown) => this.fail(error));
  }

  private async loop(signal: AbortSignal): Promise<void> {
    let backoff = 2_000;
    while (!signal.aborted) {
      try {
        const updates = await this.api.getUpdates(this.offset, this.pollTimeoutSec, signal);
        backoff = 2_000;
        for (const update of updates) {
          this.offset = update.update_id + 1;
          if (update.message) this.enqueue(() => this.onMessage(update.message!));
          if (update.callback_query) void this.onCallback(update.callback_query);
        }
        if (this.pollTimeoutSec === 0) await sleep(50, signal);
      } catch (error) {
        if (signal.aborted) return;
        // 409: another program is reading this bot (an old script, a webhook). 401: bad token.
        if (error instanceof TelegramApiError && (error.code === 409 || error.code === 401)) {
          this.fail(
            error.code === 409
              ? "Another program is already reading this bot's messages. Stop it, then reconnect."
              : "Telegram rejected the bot token."
          );
          this.stop();
          return;
        }
        this.fail(error);
        await sleep(backoff, signal);
        backoff = Math.min(backoff * 2, 60_000);
      }
    }
  }

  /** One message at a time, so replies stay in order and the conversation is never written twice. */
  private enqueue(task: () => Promise<void>): void {
    this.queue = this.queue.then(task).catch((error: unknown) => this.fail(error));
  }

  private async onMessage(message: TgMessage): Promise<void> {
    const chat = message.chat;
    const text = (message.text ?? "").trim();
    const paired = this.deps.pairedChatId();
    if (chat.type !== "private") return;

    if (/^\/pair(@\w+)?\b/i.test(text)) return this.onPair(message, text);
    if (paired === undefined || chat.id !== paired) {
      if (/^\/start\b/.test(text) && this.pairingOpen())
        await this.api.sendText(chat.id, "Отправь /pair и код из настроек Zaru.");
      return;
    }

    const command = /^\/(\w+)(?:@\w+)?\s*(.*)$/s.exec(text);
    if (command) {
      const [, name = "", rest = ""] = command;
      switch (name.toLowerCase()) {
        case "start":
        case "help":
          return void (await this.api.sendText(chat.id, HELP));
        case "approvals":
          return this.sendApprovals(chat.id, await this.deps.approvals(), true);
        case "status":
          return void (await this.api.sendText(chat.id, await this.deps.status()));
        case "new":
          await this.deps.newConversation();
          return void (await this.api.sendText(chat.id, "Начали новый разговор."));
        case "unpair":
          await this.deps.savePairing(undefined);
          this.deps.log("Telegram chat unpaired from Telegram.");
          return void (await this.api.sendText(chat.id, "Чат отвязан. Привязать снова можно из настроек Zaru."));
        default:
          if (!rest) return void (await this.api.sendText(chat.id, HELP));
      }
    }

    const media = message.voice ?? message.audio;
    if (media) return this.onVoice(chat.id, media);
    const forwarded = Boolean(message.forward_origin ?? message.forward_date);
    const body = text || (forwarded ? (message.caption ?? "").trim() : "");
    if (!body) {
      await this.api.sendText(chat.id, "Пока понимаю текст и голосовые.");
      return;
    }
    if (forwarded || body.length >= LONG_PART || this.collecting) return this.collect(chat.id, body, forwarded);
    await this.answer(chat.id, body, false);
  }

  /**
   * Forwards and long pastes come as several messages: they are joined, and forwards are handed
   * over as «сохрани:» so they land in the Vault instead of starting a conversation.
   */
  private collect(chatId: number, text: string, forwarded: boolean): void {
    const pending = this.collecting;
    if (pending) clearTimeout(pending.timer);
    const parts = [...(pending?.parts ?? []), text];
    const flush = () => {
      this.collecting = undefined;
      const joined = parts.join("\n\n");
      const isForward = forwarded || Boolean(pending?.forwarded);
      const request = isForward && !/^(?:сохрани|запомни|запиши)/iu.test(joined) ? `сохрани (переслано):\n${joined}` : joined;
      void this.answer(chatId, request, false).catch((error: unknown) =>
        this.deps.log(`Telegram: ${error instanceof Error ? error.message : String(error)}`, true)
      );
    };
    this.collecting = {
      chatId,
      parts,
      forwarded: forwarded || Boolean(pending?.forwarded),
      timer: setTimeout(flush, this.options.mergeMs ?? 2_500)
    };
  }

  private pairingOpen(): boolean {
    return Boolean(this.pair && this.pair.expiresAt > Date.now());
  }

  private async onPair(message: TgMessage, text: string): Promise<void> {
    const chat = message.chat;
    if (!this.pairingOpen()) return; // Silent: nothing to learn for a stranger.
    const pair = this.pair!;
    const code = text.replace(/^\/pair(@\w+)?/i, "").trim();
    if (code !== pair.code) {
      pair.attempts += 1;
      if (pair.attempts >= MAX_PAIR_ATTEMPTS) this.pair = undefined;
      await this.api.sendText(chat.id, this.pair ? "Код не подходит." : "Слишком много попыток. Открой привязку в Zaru заново.");
      return;
    }
    this.pair = undefined;
    const name = [message.from?.first_name, message.from?.username ? `@${message.from.username}` : ""]
      .filter(Boolean)
      .join(" ") || String(chat.id);
    await this.deps.savePairing({ id: chat.id, name });
    this.deps.log(`Telegram paired with ${name}.`);
    await this.api.sendText(chat.id, `Готово, этот чат привязан к Zaru.\n\n${HELP}`);
  }

  private async onVoice(chatId: number, media: { file_id: string; file_size?: number }): Promise<void> {
    if ((media.file_size ?? 0) > MAX_VOICE_BYTES) {
      await this.api.sendText(chatId, "Голосовое слишком длинное, до 8 МБ.");
      return;
    }
    const dir = await fs.mkdtemp(path.join(this.tempDir, "zaru-tg-"));
    try {
      await this.api.sendTyping(chatId).catch(() => undefined);
      const file = await this.api.download(media.file_id, dir);
      const text = (await this.deps.transcribe(file)).trim();
      if (!text) {
        await this.api.sendText(chatId, "Не расслышал, повтори?");
        return;
      }
      await this.api.sendText(chatId, `🎙 ${text}`);
      await this.answer(chatId, text, true);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  private async answer(chatId: number, text: string, byVoice: boolean): Promise<void> {
    const revising = this.revising;
    if (revising && this.deps.revise) {
      this.revising = undefined;
      if (revising.until > Date.now()) {
        const reply = await this.deps
          .revise(revising.kind, revising.id, text)
          .catch((error: unknown) => `⚠️ ${error instanceof Error ? error.message : String(error)}`);
        await this.api.sendText(chatId, reply);
        return;
      }
    }
    const typing = setInterval(() => void this.api.sendTyping(chatId).catch(() => undefined), 4_500);
    void this.api.sendTyping(chatId).catch(() => undefined);
    let reply: string;
    try {
      reply = await this.deps.ask(text);
    } finally {
      clearInterval(typing);
    }
    await this.api.sendText(chatId, reply);
    if (byVoice && this.deps.voiceReplies() && this.deps.voiceNote) {
      const voice = await this.deps.voiceNote(reply).catch(() => undefined);
      if (voice) {
        await this.api.sendVoice(chatId, voice).catch((error: unknown) => this.fail(error));
        await fs.rm(voice, { force: true });
      }
    }
  }

  private async sendApprovals(chatId: number, items: ApprovalItem[], replyIfEmpty: boolean): Promise<void> {
    if (!items.length) {
      if (replyIfEmpty) await this.api.sendText(chatId, "Ничего не ждёт решения.");
      return;
    }
    for (const item of items.slice(0, 10)) {
      this.announced.add(key(item));
      const token = crypto.randomBytes(6).toString("base64url");
      this.buttons.set(token, { kind: item.kind, id: item.id, title: item.title });
      // The picture first (an album can't carry buttons), then the question with the buttons.
      const images = await (this.deps.approvalImages?.(item) ?? Promise.resolve([])).catch(() => []);
      if (images.length) {
        await this.api
          .sendPhotos(chatId, images, `${KIND_ICON[item.kind]}: ${item.title}`)
          .catch((error: unknown) => this.fail(error));
      }
      const buttons = [
        [
          { text: `✅ ${item.approveLabel}`, callback_data: `a:${token}:1` },
          { text: `✖ ${item.rejectLabel}`, callback_data: `a:${token}:0` }
        ]
      ];
      if (item.kind === "draft" && this.deps.revise) buttons.push([{ text: "✏️ Поправить", callback_data: `r:${token}` }]);
      await this.api.sendText(chatId, approvalText(item), buttons);
    }
    if (items.length > 10) await this.api.sendText(chatId, `…и ещё ${items.length - 10} в Zaru.`);
  }

  /** Pushes approvals that appeared since the last check (drafts, agent branches, plans). */
  async pushNewApprovals(): Promise<void> {
    const chatId = this.deps.pairedChatId();
    if (!chatId || !this.running || !this.deps.notifyEnabled()) return;
    const items = (await this.deps.approvals().catch(() => [])).filter((item) => !this.announced.has(key(item)));
    if (!items.length) return;
    await this.sendApprovals(chatId, items, false).catch((error: unknown) => this.fail(error));
  }

  /**
   * Rings a reminder: a voice note in Zaru's voice (falls back to text) with «Принял» and «+10 мин».
   * The buttons carry the reminder id itself, so they still work after Zaru restarts.
   */
  async ring(id: string, text: string, voiceFile?: string): Promise<boolean> {
    const chatId = this.deps.pairedChatId();
    if (!chatId || !this.running) return false;
    const buttons = [[
      { text: "✅ Принял", callback_data: `k:${id}` },
      { text: "⏰ +10 мин", callback_data: `z:${id}` }
    ]];
    if (voiceFile) {
      const sent = await this.api
        .sendVoice(chatId, voiceFile, { caption: text, buttons })
        .then(() => true)
        .catch((error: unknown) => {
          this.fail(error);
          return false;
        });
      if (sent) return true;
    }
    return this.api
      .sendText(chatId, text, buttons)
      .then(() => true)
      .catch((error: unknown) => {
        this.fail(error);
        return false;
      });
  }

  private async onCallback(query: TgCallbackQuery): Promise<void> {
    const chatId = query.message?.chat.id;
    const paired = this.deps.pairedChatId();
    if (chatId === undefined || chatId !== paired || query.from.id !== paired) {
      await this.api.answerCallback(query.id).catch(() => undefined);
      return;
    }
    const reminder = /^([kz]):([a-f0-9]{6,20})$/.exec(query.data ?? "");
    if (reminder) {
      const answer = this.deps.reminderAction
        ? await this.deps.reminderAction(reminder[2]!, reminder[1] === "k" ? "done" : "snooze", query.id).catch(() => "Не получилось")
        : "Напоминания выключены";
      await this.api.answerCallback(query.id, answer).catch(() => undefined);
      if (query.message) await this.api.clearButtons(chatId, query.message.message_id).catch(() => undefined);
      return;
    }
    const revise = /^r:([\w-]+)$/.exec(query.data ?? "");
    if (revise) {
      const target = this.buttons.get(revise[1]!);
      if (!target) {
        await this.api.answerCallback(query.id, "Кнопка устарела, открой /approvals").catch(() => undefined);
        return;
      }
      // The approve / reject buttons stay usable; the next message becomes the notes.
      this.revising = { ...target, until: Date.now() + REVISE_WINDOW_MS };
      await this.api.answerCallback(query.id).catch(() => undefined);
      await this.api.sendText(chatId, `✏️ Что поправить в «${target.title}»? Напиши или скажи голосом.`);
      return;
    }
    const match = /^a:([\w-]+):([01])$/.exec(query.data ?? "");
    const target = match ? this.buttons.get(match[1]!) : undefined;
    if (!match || !target) {
      await this.api.answerCallback(query.id, "Кнопка устарела, открой /approvals").catch(() => undefined);
      return;
    }
    this.buttons.delete(match[1]!);
    if (this.revising?.id === target.id) this.revising = undefined;
    const approve = match[2] === "1";
    await this.api.answerCallback(query.id, approve ? "Выполняю…" : "Отклоняю…").catch(() => undefined);
    let result: string;
    try {
      result = `${approve ? "✅" : "✖"} ${await this.deps.decide(target.kind, target.id, approve)}`;
    } catch (error) {
      result = `⚠️ ${error instanceof Error ? error.message : String(error)}`;
    }
    const original = query.message?.text ?? "";
    await this.api
      .editText(chatId, query.message!.message_id, `${original}\n\n${result}`)
      .catch(() => this.api.sendText(chatId, result));
  }

  private fail(error: unknown): void {
    const text = this.api.scrub(error instanceof Error ? error.message : String(error));
    this.error = text;
    this.deps.log(`Telegram: ${text}`, true);
  }
}

function key(item: ApprovalItem): string {
  return `${item.kind}:${item.id}`;
}

const KIND_ICON: Record<ApprovalKind, string> = {
  draft: "📝 Черновик",
  agentBranch: "🧩 Код агента",
  codexTask: "🛠 Codex",
  computerPlan: "🖥 Действие на Mac"
};

export function approvalText(item: ApprovalItem): string {
  return [`${KIND_ICON[item.kind]}`, item.title, item.detail].filter(Boolean).join("\n");
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
