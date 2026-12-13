import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { app, BrowserWindow, globalShortcut, Menu, screen, shell } from "electron";
import type { CompanionState } from "@zaru/shared";
import { LocalStore } from "../services/localStore.js";
import { registerIpc } from "../ipc/registerIpc.js";
import { TelegramService } from "../services/telegram/telegramService.js";
import { LocalBridge } from "../services/bridge/localBridge.js";
import { QuickBar } from "./quickBar.js";
import { PhoneAccess } from "./phoneAccess.js";
import { ScreenshotMemory } from "./screenshotMemory.js";
import { renderHtmlToPng } from "./renderPng.js";
import { renderHtmlToPdf } from "./renderPdf.js";
import { ipcChannels } from "../ipc/channels.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isDev =
  process.env.VITE_DEV_SERVER_URL !== undefined || process.env.NODE_ENV === "development";
app.setPath("userData", path.join(app.getPath("appData"), "@zaru", "desktop"));
const hasSingleInstanceLock = app.requestSingleInstanceLock();

let mainWindow: BrowserWindow | undefined;
let capsuleWindow: BrowserWindow | undefined;
let store: LocalStore | undefined;
let telegram: TelegramService | undefined;
let bridge: LocalBridge | undefined;
let quickBar: QuickBar | undefined;
let phone: PhoneAccess | undefined;
let screenshots: ScreenshotMemory | undefined;
let capsuleHideTimer: NodeJS.Timeout | undefined;

const CAPSULE_SIZE = { width: 320, height: 52 };
const CAPSULE_IDLE_HIDE_MS = 2_500;
const devServerUrl = process.env.VITE_DEV_SERVER_URL ?? "http://127.0.0.1:5173";

async function loadRenderer(window: BrowserWindow, hash?: string): Promise<void> {
  if (isDev) {
    await window.loadURL(hash ? `${devServerUrl}#${hash}` : devServerUrl);
  } else {
    await window.loadFile(
      path.join(__dirname, "../../dist/index.html"),
      hash ? { hash } : undefined
    );
  }
}

function guardNavigation(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    const allowed = isDev ? url.startsWith("http://127.0.0.1:5173") : url.startsWith("file://");
    if (!allowed) event.preventDefault();
  });
}

async function createWindow(): Promise<void> {
  const preload = path.join(__dirname, "../preload/index.cjs");
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1120,
    minHeight: 760,
    title: "Zaru AI",
    backgroundColor: "#05080d",
    titleBarStyle: "hiddenInset",
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      // Keep Node out of the renderer while allowing the local preload bridge to import
      // Electron IPC modules. A bundled sandbox-compatible preload is tracked for hardening.
      sandbox: false,
      webSecurity: true
    }
  });

  guardNavigation(mainWindow);
  // While Zaru is in front its own UI shows the state; the capsule is for working elsewhere.
  mainWindow.on("focus", () => capsuleWindow?.hide());
  await loadRenderer(mainWindow);
}

/** Small always-on-top pill at the top of the screen: listening / thinking / needs an answer. */
async function createCapsuleWindow(): Promise<void> {
  const preload = path.join(__dirname, "../preload/index.cjs");
  capsuleWindow = new BrowserWindow({
    ...CAPSULE_SIZE,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    skipTaskbar: true,
    hasShadow: false,
    alwaysOnTop: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true
    }
  });
  capsuleWindow.setAlwaysOnTop(true, "floating");
  capsuleWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  guardNavigation(capsuleWindow);
  await loadRenderer(capsuleWindow, "capsule");
}

function positionCapsule(): void {
  if (!capsuleWindow || capsuleWindow.isDestroyed()) return;
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  capsuleWindow.setPosition(
    Math.round(area.x + (area.width - CAPSULE_SIZE.width) / 2),
    Math.round(area.y + 8)
  );
}

function updateCapsule(state: CompanionState): void {
  if (!capsuleWindow || capsuleWindow.isDestroyed() || !store) return;
  if (capsuleHideTimer) clearTimeout(capsuleHideTimer);
  capsuleHideTimer = undefined;
  if (!store.currentSettings().statusCapsuleEnabled) {
    capsuleWindow.hide();
    return;
  }
  if (state === "idle") {
    capsuleHideTimer = setTimeout(() => capsuleWindow?.hide(), CAPSULE_IDLE_HIDE_MS);
    return;
  }
  const zaruInFront = Boolean(mainWindow?.isVisible() && mainWindow.isFocused());
  if (zaruInFront) return;
  if (!capsuleWindow.isVisible()) {
    positionCapsule();
    capsuleWindow.showInactive();
  }
}

async function showMainWindow(): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) await createWindow();
  mainWindow?.show();
  mainWindow?.focus();
}

function toggleMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isVisible()) {
    void showMainWindow();
    // Summoning Zaru with the hotkey greets with a short status (rate-limited in the store).
    void store?.greet();
    return;
  }
  mainWindow.hide();
}

async function bootstrap(): Promise<void> {
  loadWorkspaceEnv();
  const openAIApiKey = process.env.OPENAI_API_KEY ?? readKeychainSecret("OPENAI_API_KEY");
  store = new LocalStore(app.getPath("userData"), {
    openAIApiKey,
    openAIModel: process.env.OPENAI_MODEL,
    nightRunnerPath: path.resolve(__dirname, "../night/runNight.js"),
    mediaSwiftPath: app.isPackaged
      ? path.join(process.resourcesPath, "native", "media", "zaru_media.swift")
      : path.resolve(__dirname, "../../native/media/zaru_media.swift"),
    renderPng: (pages: string[]) => renderHtmlToPng(pages),
    renderPdf: (html: string) => renderHtmlToPdf(html),
    piperScriptPath: app.isPackaged
      ? path.join(process.resourcesPath, "native", "tts", "tts_server.py")
      : path.resolve(__dirname, "../../native/tts/tts_server.py"),
    ocrBinaryPath: app.isPackaged
      ? path.join(process.resourcesPath, "native", "zaru-vision")
      : path.resolve(__dirname, "../../native/zaru-vision")
  });
  await store.init();
  store.startReminderClock();
  telegram = new TelegramService(store);
  registerIpc(store, { showMainWindow: () => void showMainWindow(), telegram });
  void telegram.init();
  // Claude Code reaches Zaru through this (see mcp/zaru-mcp.mjs).
  bridge = new LocalBridge(app.getPath("userData"), (tool, args) => store!.bridgeCall(tool, args));
  void bridge.start().catch((error: unknown) => console.error("Zaru bridge did not start:", error));
  store.subscribe((event) => {
    if (event.type === "companionState") updateCapsule(event.state);
  });
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: "Zaru AI",
        submenu: [
          { label: "Show / Hide Zaru", accelerator: "CmdOrCtrl+Alt+Z", click: toggleMainWindow },
          {
            label: "New Conversation",
            accelerator: "CmdOrCtrl+N",
            click: () => mainWindow?.webContents.send("zaru:menu:newConversation")
          },
          { type: "separator" },
          { role: "quit" }
        ]
      },
      // macOS routes Cmd+C/V/X/A/Z through the Edit menu; without it paste does nothing.
      { role: "editMenu" }
    ])
  );
  await createWindow();
  await createCapsuleWindow();
  quickBar = new QuickBar(store, loadRenderer, path.join(__dirname, "../preload/index.cjs"), {
    guard: guardNavigation,
    screenshotKey: () => screenshots?.key,
    openConversation: (id) =>
      void showMainWindow().then(() => mainWindow?.webContents.send(ipcChannels.openConversationEvent, id))
  });
  await quickBar.start().catch((error: unknown) => console.error("Zaru quick bar did not start:", error));
  screenshots = new ScreenshotMemory(store);
  screenshots.start();
  phone = new PhoneAccess(store, app.getPath("userData"));
  await phone.start().catch((error: unknown) => console.error("Zaru phone access did not start:", error));
  void store.greet();
  const registered = globalShortcut.register("CommandOrControl+Alt+Z", toggleMainWindow);
  if (!registered)
    console.warn("Zaru global shortcut CommandOrControl+Alt+Z could not be registered.");
  const voiceRegistered = globalShortcut.register("CommandOrControl+Shift+Space", () => {
    void showMainWindow().then(() => mainWindow?.webContents.send(ipcChannels.voiceToggleEvent));
  });
  if (!voiceRegistered)
    console.warn("Zaru voice shortcut CommandOrControl+Shift+Space could not be registered.");
}

function readKeychainSecret(account: string): string | undefined {
  if (process.platform !== "darwin") return undefined;
  const result = spawnSync(
    "/usr/bin/security",
    ["find-generic-password", "-s", "ai.zaru.desktop", "-a", account, "-w"],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
  );
  const value = result.status === 0 ? result.stdout.trim() : "";
  return value || undefined;
}

function loadWorkspaceEnv(): void {
  const workspaceRoot = path.resolve(__dirname, "../../../..");
  const envPath = path.join(workspaceRoot, ".env.local");
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const separator = trimmed.indexOf("=");
    if (separator <= 0) continue;
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed
      .slice(separator + 1)
      .trim()
      .replace(/^['"]|['"]$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    void showMainWindow();
  });
  app.whenReady().then(() => {
    // The packaged app takes its icon from icon.icns; in development the Dock would show Electron's.
    if (!app.isPackaged && process.platform === "darwin") {
      app.dock?.setIcon(path.resolve(__dirname, "../../build/icon.png"));
    }
    void bootstrap();
  });
}

app.on("activate", () => {
  void showMainWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  telegram?.shutdown();
  void bridge?.stop();
  void phone?.stop();
  store?.shutdown();
});
