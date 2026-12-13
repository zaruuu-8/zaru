import type { PlatformCapabilities } from "@zaru/shared";

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ComputerAction =
  | { type: "openApp"; appName: string }
  | { type: "openPath"; path: string }
  | { type: "screenshot"; displayId?: string; region?: Rectangle }
  | { type: "inspectAccessibility"; application?: string }
  | {
      type: "click";
      target: { kind: "accessible"; id: string } | { kind: "coordinate"; x: number; y: number };
    }
  | { type: "type"; text: string; sensitivity: "normal" | "sensitive" }
  | { type: "pressKey"; key: string; modifiers?: string[] }
  | { type: "scroll"; direction: "up" | "down" | "left" | "right"; amount: number };

export function getPlatformCapabilities(platform: NodeJS.Platform): PlatformCapabilities {
  const isMacOS = platform === "darwin";
  return {
    isMacOS,
    supportsAccessibilityAutomation: isMacOS,
    supportsScreenCapture: isMacOS,
    supportsNativeKeychain: isMacOS
  };
}

export function describeAction(action: ComputerAction): string {
  switch (action.type) {
    case "openApp":
      return `Open ${action.appName}`;
    case "openPath":
      return `Open selected path`;
    case "screenshot":
      return "Take a user-authorised screenshot";
    case "inspectAccessibility":
      return `Inspect ${action.application ?? "the focused application"}`;
    case "click":
      return "Click a confirmed target";
    case "type":
      return action.sensitivity === "sensitive"
        ? "Type sensitive text after confirmation"
        : "Type text";
    case "pressKey":
      return `Press ${[...(action.modifiers ?? []), action.key].join("+")}`;
    case "scroll":
      return `Scroll ${action.direction}`;
  }
}
