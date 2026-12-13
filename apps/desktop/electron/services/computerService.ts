import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { desktopCapturer, shell, systemPreferences } from "electron";
import {
  createId,
  nowIso,
  ZaruError,
  type ComputerAction,
  type ComputerActionPlan,
  type ComputerInspection,
  type MacPermissionKind,
  type MacPermissionStatus
} from "@zaru/shared";

const accessibilityScript = String.raw`
const SystemEvents = Application("System Events");
const process = SystemEvents.applicationProcesses.whose({frontmost: true})()[0];
if (!process) JSON.stringify({});
else {
  const windows = process.windows();
  const front = windows[0];
  const names = front ? front.uiElements().slice(0, 80).map((item) => {
    try { return String(item.role()) + ": " + String(item.name() || item.description() || ""); }
    catch (_) { return ""; }
  }).filter(Boolean) : [];
  JSON.stringify({application: String(process.name()), window: front ? String(front.name()) : "", elements: names});
}
`;

const typeScript = String.raw`
function run(argv) {
  const SystemEvents = Application("System Events");
  SystemEvents.keystroke(String(argv[0] || ""));
}
`;

export class ComputerService {
  private readonly plans = new Map<string, ComputerActionPlan>();
  private lastInspection: ComputerInspection | undefined;

  constructor(
    private readonly userDataPath: string,
    private readonly ocrBinaryPath?: string
  ) {}

  permissions(): MacPermissionStatus {
    if (process.platform !== "darwin") {
      return {
        microphone: "unknown",
        screen: "unknown",
        accessibility: false,
        calendar: "unknown",
        automation: "unknown"
      };
    }
    return {
      microphone: normaliseMediaStatus(systemPreferences.getMediaAccessStatus("microphone")),
      screen: normaliseMediaStatus(systemPreferences.getMediaAccessStatus("screen")),
      accessibility: systemPreferences.isTrustedAccessibilityClient(false),
      calendar: "unknown",
      automation: "unknown"
    };
  }

  async requestPermission(kind: MacPermissionKind): Promise<MacPermissionStatus> {
    if (kind === "microphone") await systemPreferences.askForMediaAccess("microphone");
    if (kind === "accessibility") systemPreferences.isTrustedAccessibilityClient(true);
    if (kind === "screen") {
      await desktopCapturer.getSources({
        types: ["screen"],
        thumbnailSize: { width: 1, height: 1 }
      });
      if (systemPreferences.getMediaAccessStatus("screen") !== "granted") {
        await shell.openExternal(
          "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
        );
      }
    }
    if (kind === "calendar") {
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars"
      );
    }
    if (kind === "automation") {
      await runProcess("osascript", ["-l", "JavaScript", "-e", accessibilityScript]).catch(
        () => undefined
      );
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation"
      );
    }
    return this.permissions();
  }

  createPlan(goal: string): ComputerActionPlan {
    const actions = parseComputerActions(goal);
    if (!actions.length) {
      throw new ZaruError(
        "TOOL_VALIDATION_FAILED",
        "I can currently plan opening an app or path, typing text, and pressing Return, Escape, or Tab."
      );
    }
    const plan: ComputerActionPlan = {
      id: createId("computer_plan"),
      goal,
      status: "waitingForPermission",
      actions,
      requiresScreenShare: actions.some(
        (action) => action.type === "type" || action.type === "pressKey"
      ),
      createdAt: nowIso()
    };
    this.plans.set(plan.id, plan);
    return plan;
  }

  listPlans(): ComputerActionPlan[] {
    return [...this.plans.values()];
  }

  async inspect(): Promise<ComputerInspection> {
    if (process.platform !== "darwin")
      throw new ZaruError("PLATFORM_UNSUPPORTED", "Mac inspection requires macOS.");
    const sources = await desktopCapturer.getSources({
      types: ["screen"],
      thumbnailSize: { width: 1440, height: 900 },
      fetchWindowIcons: false
    });
    const screenshot = sources[0]?.thumbnail;
    const accessibilitySummary = await runProcess("osascript", [
      "-l",
      "JavaScript",
      "-e",
      accessibilityScript
    ]).catch(() => "Accessibility permission is unavailable.");
    let ocrText = "";
    if (screenshot && this.ocrBinaryPath) {
      const screenshotDirectory = path.join(this.userDataPath, "screenshots");
      await fs.mkdir(screenshotDirectory, { recursive: true });
      const screenshotPath = path.join(screenshotDirectory, "latest-inspection.png");
      try {
        await fs.writeFile(screenshotPath, screenshot.toPNG());
        ocrText = await runProcess(this.ocrBinaryPath, [screenshotPath]).catch(() => "");
      } finally {
        await fs.unlink(screenshotPath).catch(() => undefined);
      }
    }
    this.lastInspection = {
      ...(screenshot ? { screenshotDataUrl: screenshot.toDataURL() } : {}),
      accessibilitySummary,
      ocrText,
      capturedAt: nowIso()
    };
    return this.lastInspection;
  }

  getLastInspection(): ComputerInspection | undefined {
    return this.lastInspection;
  }

  async execute(planId: string, approved: boolean): Promise<ComputerActionPlan> {
    const plan = this.plans.get(planId);
    if (!plan) throw new ZaruError("TOOL_VALIDATION_FAILED", "Computer action plan was not found.");
    if (!approved) {
      plan.status = "cancelled";
      return plan;
    }
    if (plan.status !== "waitingForPermission") {
      throw new ZaruError(
        "TOOL_VALIDATION_FAILED",
        "Computer action plan is not awaiting confirmation."
      );
    }
    plan.status = "running";
    try {
      for (const action of plan.actions) await executeAction(action);
      plan.status = "completed";
    } catch (error) {
      plan.status = "failed";
      throw error;
    }
    return plan;
  }
}

export function parseComputerActions(goal: string): ComputerAction[] {
  const actions: ComputerAction[] = [];
  const openMatch = goal.match(
    /(?:open|launch|start|открой|запусти)\s+([\p{L}0-9 ._-]{2,60}?)(?=\s+(?:and|then|и)\b|$|[.!?])/iu
  );
  if (openMatch?.[1]) {
    const name = normaliseApp(openMatch[1]);
    if (name) actions.push({ type: "openApp", appName: name, label: `Open ${name}` });
  }
  const typeMatch = goal.match(
    /(?:type|напечатай|введи)\s+["“]?(.+?)["”]?(?:\s+(?:and|then|и затем)\s+|$)/iu
  );
  if (typeMatch?.[1])
    actions.push({
      type: "type",
      text: typeMatch[1].trim(),
      label: "Type confirmed text",
      sensitive: false
    });
  if (/(press )?(return|enter)|нажми (enter|ввод)/iu.test(goal)) {
    actions.push({ type: "pressKey", key: "return", modifiers: [], label: "Press Return" });
  }
  if (/(press )?escape|нажми escape/iu.test(goal)) {
    actions.push({ type: "pressKey", key: "escape", modifiers: [], label: "Press Escape" });
  }
  if (/(press )?tab|нажми tab/iu.test(goal))
    actions.push({ type: "pressKey", key: "tab", modifiers: [], label: "Press Tab" });
  return actions;
}

function normaliseApp(raw: string): string | undefined {
  const cleaned = raw
    .trim()
    .replace(/[.!?]+$/g, "")
    .toLowerCase();
  return new Map([
    ["safari", "Safari"],
    ["chrome", "Google Chrome"],
    ["google chrome", "Google Chrome"],
    ["terminal", "Terminal"],
    ["finder", "Finder"],
    ["notes", "Notes"],
    ["заметки", "Notes"],
    ["telegram", "Telegram"],
    ["calendar", "Calendar"],
    ["календарь", "Calendar"],
    ["mail", "Mail"],
    ["почта", "Mail"],
    ["calculator", "Calculator"],
    ["калькулятор", "Calculator"],
    ["textedit", "TextEdit"]
  ]).get(cleaned);
}

async function executeAction(action: ComputerAction): Promise<void> {
  switch (action.type) {
    case "openApp":
      await runProcess("open", ["-a", action.appName]);
      return;
    case "openPath": {
      const error = await shell.openPath(action.path);
      if (error) throw new ZaruError("FILE_ACCESS_FAILED", error);
      return;
    }
    case "type":
      if (action.sensitive)
        throw new ZaruError("PERMISSION_DENIED", "Sensitive text entry is not supported.");
      await runProcess("osascript", ["-l", "JavaScript", "-e", typeScript, "--", action.text]);
      return;
    case "pressKey": {
      const keyCodes: Record<string, string> = { return: "36", escape: "53", tab: "48" };
      const code = keyCodes[action.key.toLowerCase()];
      if (!code) throw new ZaruError("TOOL_VALIDATION_FAILED", `Unsupported key ${action.key}.`);
      await runProcess("osascript", ["-e", `tell application "System Events" to key code ${code}`]);
    }
  }
}

function runProcess(command: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve(stdout.trim()) : reject(new Error(stderr.trim() || `${command} failed.`))
    );
  });
}

function normaliseMediaStatus(value: string): MacPermissionStatus["microphone"] {
  return value === "not-determined" ||
    value === "granted" ||
    value === "denied" ||
    value === "restricted"
    ? value
    : "unknown";
}
