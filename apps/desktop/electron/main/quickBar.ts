import { execFile } from "node:child_process";
import { BrowserWindow, clipboard, globalShortcut, ipcMain, screen, systemPreferences, type NativeImage } from "electron";
import { ipcChannels } from "../ipc/channels.js";
import type { LocalStore } from "../services/localStore.js";

/**
 * Spotlight-style Zaru: a hotkey from any app opens a small box, you type or speak,
 * Zaru answers in place and the box goes away. A second hotkey brings the text selected
 * in the app you were in, with quick actions (save, explain, translate…).
 */

const WIDTH = 680;
const MIN_HEIGHT = 76;
const MAX_HEIGHT = 560;

/** First free combination wins: ⌥Space is often taken (ChatGPT's launcher, Raycast…). */
export const QUICK_KEYS = ["Alt+Space", "CommandOrControl+Alt+Space", "Control+Alt+Z"];
export const SELECTION_KEYS = ["Alt+Shift+Space", "CommandOrControl+Alt+Shift+Space", "Control+Alt+Shift+Z"];

export interface QuickBarInfo {
  quickKey?: string;
  selectionKey?: string;
  /** Needed to copy the selection from other apps. */
  accessibility: boolean;
}

export interface QuickOpen {
  selection?: string;
  /** Why the selection could not be taken, if it could not. */
  note?: string;
}

function osascript(script: string): Promise<void> {
  return new Promise((resolve, reject) =>
    execFile("/usr/bin/osascript", ["-e", script], { timeout: 3_000 }, (error) => (error ? reject(error) : resolve()))
  );
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the clipboard held, to put it back after borrowing it for ⌘C. */
function saveClipboard(): { text: string; html: string; rtf: string; image?: NativeImage } {
  const image = clipboard.readImage();
  return {
    text: clipboard.readText(),
    html: clipboard.readHTML(),
    rtf: clipboard.readRTF(),
    ...(image.isEmpty() ? {} : { image })
  };
}

function restoreClipboard(saved: ReturnType<typeof saveClipboard>): void {
  clipboard.clear();
  clipboard.write({
    ...(saved.text ? { text: saved.text } : {}),
    ...(saved.html ? { html: saved.html } : {}),
    ...(saved.rtf ? { rtf: saved.rtf } : {}),
    ...(saved.image ? { image: saved.image } : {})
  });
}

/** Copies the selection of the frontmost app (⌘C via System Events) and restores the clipboard. */
async function captureSelection(): Promise<QuickOpen> {
  if (!systemPreferences.isTrustedAccessibilityClient(false)) {
    return { note: "Чтобы брать выделенный текст, разреши Zaru «Универсальный доступ» в Системных настройках → Конфиденциальность. Пока можно вставить текст вручную." };
  }
  const saved = saveClipboard();
  const marker = `zaru-${Date.now()}`;
  clipboard.writeText(marker);
  try {
    await osascript('tell application "System Events" to keystroke "c" using command down');
    let text = "";
    for (let i = 0; i < 12; i += 1) {
      await sleep(50);
      text = clipboard.readText();
      if (text !== marker) break;
    }
    if (!text || text === marker) return { note: "Выделенного текста не нашёл — выдели текст и нажми сочетание ещё раз, или вставь его сюда." };
    return { selection: text.slice(0, 100_000) };
  } catch {
    return { note: "Не получилось скопировать выделенное. Вставь текст вручную." };
  } finally {
    restoreClipboard(saved);
  }
}

export class QuickBar {
  private window: BrowserWindow | undefined;
  private info: QuickBarInfo = { accessibility: false };
  private lastOpen: QuickOpen = {};

  constructor(
    private readonly store: LocalStore,
    private readonly load: (window: BrowserWindow, hash: string) => Promise<void>,
    private readonly preload: string,
    private readonly hooks: {
      openConversation: (id: string) => void;
      guard: (window: BrowserWindow) => void;
      screenshotKey?: () => string | undefined;
    }
  ) {}

  async start(): Promise<QuickBarInfo> {
    this.registerIpc();
    await this.createWindow();
    const quickKey = QUICK_KEYS.find((key) => globalShortcut.register(key, () => void this.open(false)));
    const selectionKey = SELECTION_KEYS.find((key) => globalShortcut.register(key, () => void this.open(true)));
    this.info = { ...(quickKey ? { quickKey } : {}), ...(selectionKey ? { selectionKey } : {}), accessibility: systemPreferences.isTrustedAccessibilityClient(false) };
    if (!quickKey) console.warn("Zaru quick bar: no free shortcut.");
    return this.info;
  }

  private async createWindow(): Promise<void> {
    const window = new BrowserWindow({
      width: WIDTH,
      height: MIN_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      hasShadow: true,
      alwaysOnTop: true,
      webPreferences: { preload: this.preload, contextIsolation: true, nodeIntegration: false, sandbox: false, webSecurity: true }
    });
    window.setAlwaysOnTop(true, "pop-up-menu");
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    // Click elsewhere and it goes away, like Spotlight.
    window.on("blur", () => {
      if (!window.webContents.isDevToolsOpened()) this.hide();
    });
    this.hooks.guard(window);
    await this.load(window, "quickbar");
    this.window = window;
  }

  private position(height: number): void {
    if (!this.window) return;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    this.window.setBounds({
      x: Math.round(area.x + (area.width - WIDTH) / 2),
      y: Math.round(area.y + area.height * 0.2),
      width: WIDTH,
      height
    });
  }

  async open(withSelection: boolean): Promise<void> {
    if (!this.window || this.window.isDestroyed()) await this.createWindow();
    const window = this.window!;
    if (window.isVisible() && !withSelection) {
      this.hide();
      return;
    }
    // ⌘C must reach the app the user is in, so copy before the box takes focus.
    this.lastOpen = withSelection ? await captureSelection() : {};
    this.info.accessibility = systemPreferences.isTrustedAccessibilityClient(false);
    this.position(MIN_HEIGHT);
    window.show();
    window.focus();
    window.webContents.send(ipcChannels.quickbarOpened, this.lastOpen);
  }

  hide(): void {
    if (this.window?.isVisible()) this.window.hide();
  }

  private registerIpc(): void {
    ipcMain.handle(ipcChannels.quickbarAsk, async (_event, text: unknown) => {
      const message = String(text ?? "").trim().slice(0, 100_000);
      if (!message) return { reply: "" };
      const reply = await this.store.askFromChannel(message, 10 * 60_000, "quick");
      return { reply, conversationId: await this.store.quickConversationId() };
    });
    ipcMain.handle(ipcChannels.quickbarHide, () => this.hide());
    ipcMain.handle(ipcChannels.quickbarResize, (_event, height: unknown) => {
      if (!this.window) return;
      const next = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(Number(height) || MIN_HEIGHT)));
      const [x, y] = this.window.getPosition();
      this.window.setBounds({ x: x!, y: y!, width: WIDTH, height: next });
    });
    ipcMain.handle(ipcChannels.quickbarOpenChat, async () => {
      this.hide();
      this.hooks.openConversation(await this.store.quickConversationId());
    });
    ipcMain.handle(ipcChannels.quickbarInfo, () => ({
      ...this.info,
      ...(this.hooks.screenshotKey?.() ? { screenshotKey: this.hooks.screenshotKey() } : {}),
      accessibility: systemPreferences.isTrustedAccessibilityClient(false)
    }));
  }
}
