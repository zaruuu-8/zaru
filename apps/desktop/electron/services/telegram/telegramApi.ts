import fs from "node:fs/promises";
import path from "node:path";

/** Minimal Telegram Bot API client: long polling, text, voice, photos, inline buttons. No dependencies. */

export interface TgUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  username?: string;
}

export interface TgChat {
  id: number;
  type: "private" | "group" | "supergroup" | "channel";
  first_name?: string;
  username?: string;
  title?: string;
}

export interface TgMessage {
  message_id: number;
  chat: TgChat;
  from?: TgUser;
  date: number;
  text?: string;
  caption?: string;
  /** Set on forwarded messages (Bot API 7+; forward_date on older clients). */
  forward_origin?: unknown;
  forward_date?: number;
  voice?: { file_id: string; duration: number; file_size?: number; mime_type?: string };
  audio?: { file_id: string; duration: number; file_size?: number; mime_type?: string };
}

export interface TgCallbackQuery {
  id: string;
  from: TgUser;
  message?: TgMessage;
  data?: string;
}

export interface TgUpdate {
  update_id: number;
  message?: TgMessage;
  callback_query?: TgCallbackQuery;
}

export interface InlineButton {
  text: string;
  callback_data: string;
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export class TelegramApiError extends Error {
  constructor(
    message: string,
    readonly code?: number
  ) {
    super(message);
  }
}

/** Telegram's limit is 4096 characters per message. */
export const MAX_MESSAGE = 4000;

export function splitMessage(text: string, limit = MAX_MESSAGE): string[] {
  const parts: string[] = [];
  let rest = text.trim() || "…";
  while (rest.length > limit) {
    let cut = rest.lastIndexOf("\n", limit);
    if (cut < limit / 2) cut = rest.lastIndexOf(" ", limit);
    if (cut < limit / 2) cut = limit;
    parts.push(rest.slice(0, cut).trimEnd());
    rest = rest.slice(cut).trimStart();
  }
  parts.push(rest);
  return parts;
}

/** Telegram rejects photos over 10 MB; an album holds 2–10 items; a caption up to 1024 characters. */
export const MAX_PHOTO_BYTES = 10_000_000;
export const MAX_ALBUM = 10;
const MAX_CAPTION = 1024;

export function isBotToken(token: string): boolean {
  return /^\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(token);
}

export class TelegramApi {
  private readonly base: string;
  private readonly fileBase: string;

  constructor(
    private readonly token: string,
    private readonly fetchImpl: FetchLike = fetch
  ) {
    this.base = `https://api.telegram.org/bot${token}`;
    this.fileBase = `https://api.telegram.org/file/bot${token}`;
  }

  /** Never let the token leak into an error message or a log line. */
  scrub(text: string): string {
    return text.split(this.token).join("<token>");
  }

  async call<T>(method: string, body: Record<string, unknown> = {}, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal ? { signal } : {})
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new TelegramApiError(this.scrub(`Telegram is unreachable: ${error instanceof Error ? error.message : String(error)}`));
    }
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    };
    if (!data.ok) {
      throw new TelegramApiError(
        this.scrub(data.description ?? `Telegram ${method} failed (${response.status}).`),
        data.error_code ?? response.status
      );
    }
    return data.result as T;
  }

  getMe(): Promise<TgUser> {
    return this.call<TgUser>("getMe");
  }

  /** Long polling only works without a webhook; dropping one keeps pending messages. */
  deleteWebhook(): Promise<boolean> {
    return this.call<boolean>("deleteWebhook", { drop_pending_updates: false });
  }

  getUpdates(offset: number, timeoutSec: number, signal?: AbortSignal): Promise<TgUpdate[]> {
    return this.call<TgUpdate[]>(
      "getUpdates",
      { offset, timeout: timeoutSec, allowed_updates: ["message", "callback_query"] },
      signal
    );
  }

  async sendText(
    chatId: number,
    text: string,
    buttons?: InlineButton[][],
    options: { silent?: boolean } = {}
  ): Promise<TgMessage[]> {
    const parts = splitMessage(text);
    const sent: TgMessage[] = [];
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1;
      sent.push(
        await this.call<TgMessage>("sendMessage", {
          chat_id: chatId,
          text: part,
          link_preview_options: { is_disabled: true },
          ...(options.silent ? { disable_notification: true } : {}),
          ...(last && buttons ? { reply_markup: { inline_keyboard: buttons } } : {})
        })
      );
    }
    return sent;
  }

  editText(chatId: number, messageId: number, text: string): Promise<unknown> {
    return this.call("editMessageText", {
      chat_id: chatId,
      message_id: messageId,
      text: splitMessage(text)[0],
      link_preview_options: { is_disabled: true }
    });
  }

  /** Takes the buttons off a message (after «Принял»). */
  clearButtons(chatId: number, messageId: number): Promise<unknown> {
    return this.call("editMessageReplyMarkup", { chat_id: chatId, message_id: messageId, reply_markup: { inline_keyboard: [] } });
  }

  answerCallback(id: string, text?: string): Promise<unknown> {
    return this.call("answerCallbackQuery", { callback_query_id: id, ...(text ? { text } : {}) });
  }

  sendTyping(chatId: number, action: "typing" | "record_voice" = "typing"): Promise<unknown> {
    return this.call("sendChatAction", { chat_id: chatId, action });
  }

  setCommands(commands: { command: string; description: string }[]): Promise<unknown> {
    return this.call("setMyCommands", { commands });
  }

  /** Downloads a file the user sent (voice note) into `dir`. Bots may fetch up to 20 MB. */
  async download(fileId: string, dir: string): Promise<string> {
    const file = await this.call<{ file_path?: string; file_size?: number }>("getFile", { file_id: fileId });
    if (!file.file_path) throw new TelegramApiError("Telegram did not return the file.");
    const response = await this.fetchImpl(`${this.fileBase}/${file.file_path}`);
    if (!response.ok) throw new TelegramApiError(`Could not download the file (${response.status}).`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const out = path.join(dir, `tg-${Date.now()}${path.extname(file.file_path) || ".oga"}`);
    await fs.writeFile(out, bytes);
    return out;
  }

  /**
   * Sends local images: one as a photo, several as an album (the caption goes on the first).
   * Files over Telegram's photo limit are left out. Returns how many were sent.
   */
  async sendPhotos(chatId: number, files: string[], caption?: string): Promise<number> {
    const photos: Array<{ name: string; bytes: Buffer }> = [];
    for (const file of files) {
      if (photos.length >= MAX_ALBUM) break;
      const stat = await fs.stat(file).catch(() => undefined);
      if (!stat?.isFile() || stat.size > MAX_PHOTO_BYTES) continue;
      photos.push({ name: path.basename(file), bytes: await fs.readFile(file) });
    }
    if (!photos.length) return 0;
    const text = caption?.slice(0, MAX_CAPTION);
    const form = new FormData();
    form.append("chat_id", String(chatId));
    const blob = (bytes: Buffer, name: string) =>
      new Blob([new Uint8Array(bytes)], { type: /\.png$/i.test(name) ? "image/png" : /\.webp$/i.test(name) ? "image/webp" : "image/jpeg" });
    let method: string;
    if (photos.length === 1) {
      method = "sendPhoto";
      form.append("photo", blob(photos[0]!.bytes, photos[0]!.name), photos[0]!.name);
      if (text) form.append("caption", text);
    } else {
      method = "sendMediaGroup";
      const media = photos.map((photo, index) => ({
        type: "photo",
        media: `attach://p${index}`,
        ...(index === 0 && text ? { caption: text } : {})
      }));
      form.append("media", JSON.stringify(media));
      photos.forEach((photo, index) => form.append(`p${index}`, blob(photo.bytes, photo.name), photo.name));
    }
    const response = await this.fetchImpl(`${this.base}/${method}`, { method: "POST", body: form });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!data.ok) throw new TelegramApiError(this.scrub(data.description ?? `${method} failed.`));
    return photos.length;
  }

  /** Sends local files as documents, one message each; the caption goes on the first. Returns how many were sent. */
  async sendDocuments(chatId: number, files: string[], caption?: string): Promise<number> {
    let sent = 0;
    for (const file of files) {
      const stat = await fs.stat(file).catch(() => undefined);
      if (!stat?.isFile() || stat.size > 45_000_000) continue;
      const form = new FormData();
      form.append("chat_id", String(chatId));
      const name = path.basename(file);
      form.append("document", new Blob([new Uint8Array(await fs.readFile(file))], { type: /\.pdf$/i.test(name) ? "application/pdf" : "text/markdown" }), name);
      if (sent === 0 && caption) form.append("caption", caption.slice(0, MAX_CAPTION));
      const response = await this.fetchImpl(`${this.base}/sendDocument`, { method: "POST", body: form });
      const data = (await response.json().catch(() => ({}))) as { ok?: boolean; description?: string };
      if (!data.ok) throw new TelegramApiError(this.scrub(data.description ?? "sendDocument failed."));
      sent += 1;
    }
    return sent;
  }

  /** Sends an OGG/Opus file as a voice note, optionally with a caption and buttons under it. */
  async sendVoice(
    chatId: number,
    file: string,
    options: { caption?: string; buttons?: InlineButton[][] } = {}
  ): Promise<unknown> {
    const form = new FormData();
    form.append("chat_id", String(chatId));
    form.append("voice", new Blob([await fs.readFile(file)], { type: "audio/ogg" }), "reply.ogg");
    if (options.caption) form.append("caption", options.caption.slice(0, MAX_CAPTION));
    if (options.buttons) form.append("reply_markup", JSON.stringify({ inline_keyboard: options.buttons }));
    const response = await this.fetchImpl(`${this.base}/sendVoice`, { method: "POST", body: form });
    const data = (await response.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!data.ok) throw new TelegramApiError(this.scrub(data.description ?? "sendVoice failed."));
    return data;
  }
}
