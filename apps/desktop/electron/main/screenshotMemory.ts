import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { globalShortcut, Notification, systemPreferences } from "electron";
import type { LocalStore } from "../services/localStore.js";

/** First free combination wins. */
export const SCREENSHOT_KEYS = ["Alt+Shift+S", "CommandOrControl+Alt+Shift+S", "Control+Alt+Shift+S"];

function notify(title: string, body: string): void {
  if (Notification.isSupported()) new Notification({ title, body, silent: true }).show();
}

/**
 * Hotkey → macOS selection crosshair (Space switches to a window) → the picture and its text
 * (read on this Mac) go to Second Brain → Входящие, filed under a project when it fits.
 */
export class ScreenshotMemory {
  key: string | undefined;
  private busy = false;

  constructor(private readonly store: LocalStore) {}

  start(): string | undefined {
    this.key = SCREENSHOT_KEYS.find((key) => globalShortcut.register(key, () => void this.capture()));
    if (!this.key) console.warn("Zaru screenshot shortcut: no free combination.");
    return this.key;
  }

  async capture(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-shot-"));
    const file = path.join(dir, "shot.png");
    try {
      // -i: choose an area (Space = a window, Esc = cancel); -x: no shutter sound.
      await new Promise<void>((resolve) => execFile("/usr/sbin/screencapture", ["-i", "-x", file], () => resolve()));
      const taken = await fs.stat(file).then((stat) => stat.size > 0, () => false);
      if (!taken) return; // cancelled
      if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
        notify(
          "Zaru: нужен доступ к экрану",
          "Без «Записи экрана» macOS отдаёт только обои. Разреши Zaru AI в Настройки → Конфиденциальность → Запись экрана."
        );
      }
      notify("Zaru", "Читаю скриншот…");
      const result = await this.store.saveScreenshot(file);
      notify("Сохранил в Second Brain", result);
    } catch (error) {
      notify("Скриншот не сохранился", error instanceof Error ? error.message : String(error));
    } finally {
      this.busy = false;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
