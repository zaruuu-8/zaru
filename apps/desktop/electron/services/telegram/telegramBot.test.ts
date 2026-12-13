// @vitest-environment node
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { ApprovalItem } from "@zaru/shared";
import { isBotToken, splitMessage, type TgUpdate } from "./telegramApi.js";
import { TelegramBot, type TelegramBotDeps } from "./telegramBot.js";

const TOKEN = "123456789:AAH-secret_token_value_abcdefghijklmnop";

/** A fake Telegram server: queued updates in, recorded calls out. */
function fakeTelegram() {
  const updates: TgUpdate[] = [];
  const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
  let nextId = 1;
  let messageId = 100;
  const fetch = async (url: string, init?: RequestInit) => {
    const method = url.split("/").pop()!;
    const body =
      typeof init?.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : init?.body instanceof FormData
          ? Object.fromEntries([...init.body.entries()].map(([name, value]) => [name, typeof value === "string" ? value : `file:${(value as File).name}`]))
          : {};
    calls.push({ method, body });
    const ok = (result: unknown) => new Response(JSON.stringify({ ok: true, result }));
    switch (method) {
      case "getMe":
        return ok({ id: 1, is_bot: true, username: "jarvis_bot" });
      case "getUpdates": {
        const offset = Number(body.offset ?? 0);
        return ok(updates.filter((update) => update.update_id >= offset));
      }
      case "sendMessage":
        return ok({ message_id: messageId++, chat: { id: body.chat_id, type: "private" }, date: 0, text: body.text });
      default:
        return ok(true);
    }
  };
  const push = (chatId: number, text: string, from = chatId) =>
    updates.push({
      update_id: nextId++,
      message: { message_id: nextId, date: 0, chat: { id: chatId, type: "private" }, from: { id: from, first_name: "Z" }, text }
    });
  const press = (chatId: number, data: string, text = "") =>
    updates.push({
      update_id: nextId++,
      callback_query: {
        id: `cb${nextId}`,
        from: { id: chatId },
        data,
        message: { message_id: 7, date: 0, chat: { id: chatId, type: "private" }, text }
      }
    });
  const pushRaw = (update: TgUpdate) => updates.push(update);
  const sent = (chatId?: number) =>
    calls
      .filter((call) => call.method === "sendMessage" && (chatId === undefined || call.body.chat_id === chatId))
      .map((call) => String(call.body.text));
  return { fetch, push, pushRaw, press, calls, sent };
}

function deps(over: Partial<TelegramBotDeps> = {}) {
  const state: { chat?: number | undefined; asked: string[]; decided: string[]; logs: string[] } = {
    asked: [],
    decided: [],
    logs: []
  };
  const approvals: ApprovalItem[] = [];
  const value: TelegramBotDeps = {
    ask: async (text) => {
      state.asked.push(text);
      return `reply to ${text}`;
    },
    newConversation: async () => undefined,
    transcribe: async () => "voice text",
    approvals: async () => approvals,
    decide: async (kind, id, approve) => {
      state.decided.push(`${kind}:${id}:${approve}`);
      return approve ? "merged" : "discarded";
    },
    status: async () => "all good",
    pairedChatId: () => state.chat,
    savePairing: async (chat) => {
      state.chat = chat?.id;
    },
    voiceReplies: () => false,
    notifyEnabled: () => true,
    log: (summary) => state.logs.push(summary),
    ...over
  };
  return { value, state, approvals };
}

const bots: TelegramBot[] = [];
afterEach(() => bots.splice(0).forEach((bot) => bot.stop()));

async function until(check: () => boolean, ms = 2_000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function startBot(d: ReturnType<typeof deps>, tg: ReturnType<typeof fakeTelegram>) {
  const bot = new TelegramBot(TOKEN, d.value, { fetch: tg.fetch, pollTimeoutSec: 0, approvalsEveryMs: 0 });
  bots.push(bot);
  await bot.start();
  return bot;
}

describe("telegram helpers", () => {
  it("validates tokens and splits long messages", () => {
    expect(isBotToken(TOKEN)).toBe(true);
    expect(isBotToken("hello")).toBe(false);
    const parts = splitMessage(`${"a ".repeat(3000)}`, 4000);
    expect(parts.length).toBe(2);
    expect(parts.every((part) => part.length <= 4000)).toBe(true);
  });
});

describe("TelegramBot", () => {
  it("ignores everyone until a chat pairs with the one-time code", async () => {
    const tg = fakeTelegram();
    const d = deps();
    const bot = await startBot(d, tg);
    tg.push(555, "hello");
    tg.push(555, "/pair 000000");
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(d.state.asked).toEqual([]);
    expect(tg.sent(555)).toEqual([]); // no pairing open: silent

    const code = bot.startPairing();
    tg.push(777, "/pair 999999x");
    tg.push(42, `/pair ${code}`);
    await until(() => d.state.chat === 42);
    expect(tg.sent(777)).toEqual(["Код не подходит."]);
    expect(bot.status().pairCode).toBeUndefined();

    tg.push(42, "what's up");
    tg.push(555, "let me in");
    await until(() => tg.sent(42).includes("reply to what's up"));
    expect(d.state.asked).toEqual(["what's up"]);
  });

  it("closes pairing after too many wrong codes", async () => {
    const tg = fakeTelegram();
    const d = deps();
    const bot = await startBot(d, tg);
    const code = bot.startPairing();
    for (let i = 0; i < 5; i += 1) tg.push(9, "/pair 1");
    tg.push(9, `/pair ${code}`);
    await until(() => tg.sent(9).length >= 5);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(d.state.chat).toBeUndefined();
  });

  it("turns approvals into buttons and decides on a tap from the paired chat only", async () => {
    const tg = fakeTelegram();
    const d = deps();
    d.state.chat = 42;
    await startBot(d, tg);
    d.approvals.push({
      id: "run-1",
      kind: "agentBranch",
      title: "Builder: add helper",
      detail: "review: APPROVE",
      approveLabel: "Merge",
      rejectLabel: "Discard"
    });
    tg.push(42, "/approvals");
    await until(() => tg.calls.some((call) => call.method === "sendMessage" && call.body.reply_markup));
    const markup = tg.calls.find((call) => call.body.reply_markup)!.body.reply_markup as {
      inline_keyboard: Array<Array<{ callback_data: string }>>;
    };
    const approve = markup.inline_keyboard[0]![0]!.callback_data;
    expect(approve.length).toBeLessThanOrEqual(64);

    tg.press(555, approve); // a stranger's tap does nothing
    tg.press(42, approve, "Builder: add helper");
    await until(() => d.state.decided.length === 1);
    expect(d.state.decided).toEqual(["agentBranch:run-1:true"]);
    await until(() => tg.calls.some((call) => call.method === "editMessageText"));
    expect(String(tg.calls.find((call) => call.method === "editMessageText")!.body.text)).toContain("✅ merged");

    tg.press(42, approve); // a used button is spent
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(d.state.decided.length).toBe(1);
  });

  it("transcribes voice notes and answers them", async () => {
    const tg = fakeTelegram();
    const fetch = async (url: string, init?: RequestInit) => {
      if (url.includes("/getFile")) return new Response(JSON.stringify({ ok: true, result: { file_path: "voice/a.oga" } }));
      if (url.includes("/file/bot")) return new Response(new Uint8Array([1, 2, 3]));
      return tg.fetch(url, init);
    };
    const heard: string[] = [];
    const d = deps({
      transcribe: async (file) => {
        heard.push(file);
        return "напомни купить молоко";
      }
    });
    d.state.chat = 42;
    const bot = new TelegramBot(TOKEN, d.value, { fetch, pollTimeoutSec: 0, approvalsEveryMs: 0 });
    bots.push(bot);
    await bot.start();
    tg.pushRaw({
      update_id: 99,
      message: { message_id: 5, date: 0, chat: { id: 42, type: "private" }, voice: { file_id: "f1", duration: 2 } }
    });
    await until(() => tg.sent(42).includes("reply to напомни купить молоко"));
    expect(tg.sent(42)).toContain("🎙 напомни купить молоко");
    expect(heard[0]).toMatch(/\.oga$/);
  });

  it("never puts the token into errors or logs", async () => {
    const d = deps();
    const fetch = async () => {
      throw new Error(`connect failed for https://api.telegram.org/bot${TOKEN}/getMe`);
    };
    const bot = new TelegramBot(TOKEN, d.value, { fetch, pollTimeoutSec: 0, approvalsEveryMs: 0 });
    await expect(bot.start()).rejects.toThrow(/<token>/);
    await bot.start().catch((error: Error) => expect(error.message).not.toContain(TOKEN));
  });

  it("pushes only approvals that appeared after start", async () => {
    const tg = fakeTelegram();
    const d = deps();
    d.state.chat = 42;
    d.approvals.push({ id: "old", kind: "draft", title: "old draft", detail: "", approveLabel: "Ready", rejectLabel: "Reject" });
    const bot = await startBot(d, tg);
    d.approvals.push({ id: "new", kind: "draft", title: "new draft", detail: "", approveLabel: "Ready", rejectLabel: "Reject" });
    await bot.pushNewApprovals();
    await bot.pushNewApprovals();
    const texts = tg.sent(42);
    expect(texts.filter((text) => text.includes("new draft")).length).toBe(1);
    expect(texts.some((text) => text.includes("old draft"))).toBe(false);
  });

  it("sends a draft's slides as an album before the approval buttons", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-tg-"));
    const files = ["slide-01.png", "slide-02.png"].map((name) => path.join(dir, name));
    await Promise.all(files.map((file) => fs.writeFile(file, Buffer.from([137, 80, 78, 71]))));
    const tg = fakeTelegram();
    const d = deps({ approvalImages: async (item) => (item.kind === "draft" ? [...files, path.join(dir, "missing.png")] : []) });
    d.state.chat = 42;
    const bot = await startBot(d, tg);
    d.approvals.push({ id: "Content/Review/x", kind: "draft", title: "5 tips", detail: "carousel", approveLabel: "Ready", rejectLabel: "Reject" });
    d.approvals.push({ id: "run-2", kind: "agentBranch", title: "Builder", detail: "", approveLabel: "Merge", rejectLabel: "Discard" });
    await bot.pushNewApprovals();
    const methods = tg.calls.map((call) => call.method).filter((method) => method.startsWith("send"));
    expect(methods).toEqual(["sendMediaGroup", "sendMessage", "sendMessage"]);
    const album = tg.calls.find((call) => call.method === "sendMediaGroup")!.body;
    expect(JSON.parse(String(album.media))).toEqual([
      { type: "photo", media: "attach://p0", caption: "📝 Черновик: 5 tips" },
      { type: "photo", media: "attach://p1" }
    ]);
    expect(album.p0).toBe("file:slide-01.png");
    expect(tg.calls.find((call) => call.body.reply_markup)!.body.text).toContain("5 tips");
    await fs.rm(dir, { recursive: true, force: true });
  });

  it("takes the next message after «Поправить» as notes for the draft", async () => {
    const tg = fakeTelegram();
    const revised: string[] = [];
    const d = deps({
      revise: async (kind, id, notes) => {
        revised.push(`${kind}:${id}:${notes}`);
        return "переделываю";
      }
    });
    d.state.chat = 42;
    await startBot(d, tg);
    d.approvals.push({ id: "Content/Review/x", kind: "draft", title: "5 tips", detail: "", approveLabel: "Ready", rejectLabel: "Reject" });
    d.approvals.push({ id: "run-3", kind: "agentBranch", title: "Builder", detail: "", approveLabel: "Merge", rejectLabel: "Discard" });
    tg.push(42, "/approvals");
    await until(() => tg.calls.filter((call) => call.body.reply_markup).length === 2);
    const [draft, branch] = tg.calls
      .filter((call) => call.body.reply_markup)
      .map((call) => (call.body.reply_markup as { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> }).inline_keyboard);
    expect(branch!.length).toBe(1); // only drafts can be revised
    const reviseButton = draft![1]![0]!;
    expect(reviseButton.text).toBe("✏️ Поправить");

    tg.press(42, reviseButton.callback_data);
    await until(() => tg.sent(42).some((text) => text.startsWith("✏️ Что поправить в «5 tips»")));
    tg.push(42, "сделай обложку короче");
    await until(() => tg.sent(42).includes("переделываю"));
    expect(revised).toEqual(["draft:Content/Review/x:сделай обложку короче"]);

    tg.push(42, "а теперь просто вопрос"); // the next message is a normal chat again
    await until(() => tg.sent(42).includes("reply to а теперь просто вопрос"));
    expect(revised.length).toBe(1);
  });

  it("rings a reminder with buttons and passes the tap on", async () => {
    const tg = fakeTelegram();
    const taps: string[] = [];
    const d = deps({
      reminderAction: async (id, action, callbackId) => {
        taps.push(`${id}:${action}:${callbackId}`);
        return action === "done" ? "Принято" : "Напомню через 10 минут";
      }
    });
    d.state.chat = 42;
    const bot = await startBot(d, tg);
    expect(await bot.ring("a1b2c3d4e5", "⏰ Напоминание: Позвонить маме")).toBe(true);
    const sent = tg.calls.find((call) => call.method === "sendMessage" && call.body.reply_markup)!;
    expect(sent.body.text).toBe("⏰ Напоминание: Позвонить маме");
    const [[accept, snooze]] = (sent.body.reply_markup as { inline_keyboard: Array<Array<{ callback_data: string }>> }).inline_keyboard as [[{ callback_data: string }, { callback_data: string }]];
    expect([accept.callback_data, snooze.callback_data]).toEqual(["k:a1b2c3d4e5", "z:a1b2c3d4e5"]);

    tg.press(555, accept.callback_data); // a stranger's tap does nothing
    tg.press(42, accept.callback_data);
    await until(() => tg.calls.some((call) => call.method === "editMessageReplyMarkup"));
    expect(taps).toEqual([expect.stringMatching(/^a1b2c3d4e5:done:cb\d+$/)]);
    expect(tg.calls.find((call) => call.method === "answerCallbackQuery" && call.body.text)!.body.text).toBe("Принято");
  });
});

describe("forwards and long pastes", () => {
  it("joins forwarded parts and hands them over as «сохрани (переслано)»", async () => {
    const tg = fakeTelegram();
    const d = deps();
    d.state.chat = 42;
    const bot = new TelegramBot(TOKEN, d.value, { fetch: tg.fetch, pollTimeoutSec: 0, approvalsEveryMs: 0, mergeMs: 30 });
    bots.push(bot);
    await bot.start();
    const forward = (id: number, text: string) =>
      tg.pushRaw({
        update_id: id,
        message: { message_id: id, date: 0, chat: { id: 42, type: "private" }, text, forward_date: 1, forward_origin: { type: "user" } }
      });
    forward(201, "Первая часть ответа ChatGPT");
    forward(202, "Вторая часть");
    await until(() => tg.sent(42).some((text) => text.startsWith("reply to сохрани")));
    expect(tg.sent(42)).toContain("reply to сохрани (переслано):\nПервая часть ответа ChatGPT\n\nВторая часть");
  });
});
