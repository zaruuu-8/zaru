import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ipcChannels } from "../ipc/channels.js";

// The app loads index.cts (a sandboxed CJS preload with its own copy of the channel table),
// so a channel or API added only to index.ts never reaches the window.
describe("preload", () => {
  const cts = fs.readFileSync(path.join(__dirname, "index.cts"), "utf8");
  const ts = fs.readFileSync(path.join(__dirname, "index.ts"), "utf8");

  it("index.cts has every IPC channel with the same name", () => {
    const missing = Object.entries(ipcChannels).filter(([key, value]) => !cts.includes(`${key}: "${value}"`));
    expect(missing).toEqual([]);
  });

  it("index.cts exposes every API group of index.ts", () => {
    const groups = (text: string) => [...text.matchAll(/^ {2}(\w+): \{$/gm)].map((match) => match[1]).sort();
    expect(groups(cts)).toEqual(groups(ts));
  });
});
