import { ipcMain, powerMonitor, powerSaveBlocker } from "electron";
import type { AppSettings } from "@zaru/shared";
import { ipcChannels } from "../ipc/channels.js";
import type { LocalStore } from "../services/localStore.js";
import { PhoneServer, phoneEndpoints, type PhoneEndpoints } from "../services/bridge/phoneServer.js";

export interface PhoneInfo {
  enabled: boolean;
  running: boolean;
  error?: string;
  endpoints: PhoneEndpoints;
  token: string;
  keepAwake: boolean;
  awakeNow: boolean;
  onBattery: boolean;
}

/** Siri answers aloud, so Markdown marks would be read out. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (код в приложении) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*[-*•]\s+/gm, "— ")
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, "$1$2")
    .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,!?]|$)/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Starts and stops the phone endpoint and the keep-awake lock as the settings say. */
export class PhoneAccess {
  private readonly server: PhoneServer;
  private blocker: number | undefined;
  private error: string | undefined;

  constructor(
    private readonly store: LocalStore,
    userDataPath: string
  ) {
    this.server = new PhoneServer(userDataPath, async (text) =>
      speakable(await this.store.askFromChannel(text, 5 * 60_000, "phone"))
    );
  }

  async start(): Promise<void> {
    ipcMain.handle(ipcChannels.phoneInfo, () => this.info());
    ipcMain.handle(ipcChannels.phoneRegenerate, async () => {
      await this.server.regenerate();
      return this.info();
    });
    this.store.onSettingsChanged((settings) => void this.sync(settings));
    powerMonitor.on("on-ac", () => this.syncAwake(this.store.settings));
    powerMonitor.on("on-battery", () => this.syncAwake(this.store.settings));
    await this.sync(this.store.settings);
  }

  private async sync(settings: AppSettings): Promise<void> {
    if (settings.phoneAccess && !this.server.running) {
      try {
        await this.server.start();
        this.error = undefined;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        this.error =
          code === "EADDRINUSE"
            ? "Порт 47821 занят другой программой."
            : error instanceof Error
              ? error.message
              : String(error);
      }
    } else if (!settings.phoneAccess && this.server.running) {
      await this.server.stop();
    }
    this.syncAwake(settings);
  }

  /** Only while charging: a sleeping Mac can't answer Siri, but the battery matters more. */
  private syncAwake(settings: AppSettings): void {
    const want = settings.phoneAccess && settings.phoneKeepAwake && !powerMonitor.isOnBatteryPower();
    if (want && this.blocker === undefined) {
      this.blocker = powerSaveBlocker.start("prevent-app-suspension");
    } else if (!want && this.blocker !== undefined) {
      powerSaveBlocker.stop(this.blocker);
      this.blocker = undefined;
    }
  }

  async info(): Promise<PhoneInfo> {
    const settings = this.store.settings;
    return {
      enabled: settings.phoneAccess,
      running: this.server.running,
      ...(this.error ? { error: this.error } : {}),
      endpoints: phoneEndpoints(),
      token: await this.server.getToken(),
      keepAwake: settings.phoneKeepAwake,
      awakeNow: this.blocker !== undefined,
      onBattery: powerMonitor.isOnBatteryPower()
    };
  }

  async stop(): Promise<void> {
    if (this.blocker !== undefined) powerSaveBlocker.stop(this.blocker);
    await this.server.stop();
  }
}
