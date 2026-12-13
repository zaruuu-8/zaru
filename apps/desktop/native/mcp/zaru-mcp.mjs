#!/usr/bin/env node
// Zaru as an MCP server for Claude Code (stdio, newline-delimited JSON-RPC).
// It does nothing itself: every tool is forwarded to the running Zaru app through its local
// bridge (127.0.0.1, token in ~/Library/Application Support/@zaru/desktop/bridge.json).
// No dependencies, so it runs with the app's own binary: ELECTRON_RUN_AS_NODE=1 "Zaru AI" zaru-mcp.mjs

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const VERSION = "1.0.0";
const BRIDGE_FILE =
  process.env.ZARU_BRIDGE_FILE ?? path.join(os.homedir(), "Library", "Application Support", "@zaru", "desktop", "bridge.json");

const TOOLS = [
  {
    name: "zaru_ask",
    description:
      "Send a message to Zaru, the user's personal assistant app, exactly as if typed in Zaru's chat, and get its reply. " +
      "Use for Zaru commands: reminders («напомни завтра в 10 …», «какие напоминания»), «запомни …», night tasks («поставь на ночь …»), " +
      "backups («сделай бэкап»), imports, project commands, morning brief, and for questions about the user's life and projects " +
      "that Zaru answers from its own memory. Write in the user's language. Can take up to a few minutes.",
    inputSchema: {
      type: "object",
      properties: { message: { type: "string", description: "What to say to Zaru." } },
      required: ["message"]
    },
    bridge: "ask"
  },
  {
    name: "zaru_search",
    description:
      "Search the user's Second Brain (Obsidian vault indexed by Zaru): notes, project cards, imported ChatGPT/Claude/Codex chats, " +
      "auto-memory. Returns titles, vault paths and excerpts. Private folders (journal, CRM, finance) are hidden unless the user allowed them.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "number", description: "1–20, default 8" }
      },
      required: ["query"]
    },
    bridge: "search"
  },
  {
    name: "zaru_read_note",
    description: "Read one note of the Second Brain by its vault-relative path (as returned by zaru_search).",
    inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
    bridge: "read_note"
  },
  {
    name: "zaru_save",
    description:
      "Save a text into the Second Brain (Zaru AI/Входящие) with a title, summary and key points; optionally linked to a project card. " +
      "Use when the user asks to save or remember something long from this chat.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string" },
        project: { type: "string", description: "Project name, if the text belongs to one." }
      },
      required: ["text"]
    },
    bridge: "save"
  },
  {
    name: "zaru_projects",
    description: "List the user's project cards (name, area, status, one-line summary).",
    inputSchema: { type: "object", properties: {} },
    bridge: "projects"
  },
  {
    name: "zaru_project",
    description: "Full card of one project: what it is, state, next steps, decisions, notes, folders, links.",
    inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] },
    bridge: "project"
  }
];

const INSTRUCTIONS =
  "Zaru is the user's personal assistant app on this Mac, with their Second Brain (Obsidian), reminders, Telegram and night tasks. " +
  "Use zaru_search / zaru_project to recall what the user has worked on before answering about their projects, study or career. " +
  "Use zaru_ask for anything Zaru should do (reminders, «запомни», night queue). Sending, publishing, deleting and paying still need the user's approval inside Zaru.";

async function readBridge() {
  const raw = await readFile(BRIDGE_FILE, "utf8");
  const info = JSON.parse(raw);
  if (!info.port || !info.token) throw new Error("bridge.json is incomplete");
  return info;
}

async function health(info) {
  const res = await fetch(`http://127.0.0.1:${info.port}/health`, {
    headers: { authorization: `Bearer ${info.token}` },
    signal: AbortSignal.timeout(2_000)
  });
  return res.ok;
}

/** The running Zaru, starting the app if needed (it creates bridge.json on start). */
async function connect() {
  const tryOnce = async () => {
    const info = await readBridge();
    return (await health(info)) ? info : undefined;
  };
  const ready = await tryOnce().catch(() => undefined);
  if (ready) return ready;
  if (process.env.ZARU_NO_LAUNCH) throw new Error("Zaru is not running.");
  await new Promise((resolve) => execFile("/usr/bin/open", ["-g", "-a", "Zaru AI"], () => resolve()));
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    const info = await tryOnce().catch(() => undefined);
    if (info) return info;
  }
  throw new Error("Zaru не запущен и не открылся. Открой приложение Zaru AI и повтори.");
}

async function callBridge(tool, args) {
  const info = await connect();
  const res = await fetch(`http://127.0.0.1:${info.port}/tool`, {
    method: "POST",
    headers: { authorization: `Bearer ${info.token}`, "content-type": "application/json" },
    body: JSON.stringify({ tool, args }),
    signal: AbortSignal.timeout(tool === "ask" ? 11 * 60_000 : 2 * 60_000)
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Zaru answered ${res.status}`);
  return String(body.text ?? "");
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handle(request) {
  const { id, method, params } = request;
  const isCall = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case "initialize":
        result = {
          protocolVersion: params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "zaru", version: VERSION },
          instructions: INSTRUCTIONS
        };
        break;
      case "ping":
        result = {};
        break;
      case "tools/list":
        result = { tools: TOOLS.map(({ bridge: _bridge, ...tool }) => tool) };
        break;
      case "tools/call": {
        const tool = TOOLS.find((item) => item.name === params?.name);
        if (!tool) throw Object.assign(new Error(`Unknown tool ${params?.name}`), { code: -32602 });
        try {
          const text = await callBridge(tool.bridge, params?.arguments ?? {});
          result = { content: [{ type: "text", text }] };
        } catch (error) {
          result = { content: [{ type: "text", text: `Zaru: ${error instanceof Error ? error.message : String(error)}` }], isError: true };
        }
        break;
      }
      default:
        if (!isCall || method?.startsWith("notifications/")) return;
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
    if (isCall) send({ jsonrpc: "2.0", id, result });
  } catch (error) {
    if (isCall) send({ jsonrpc: "2.0", id, error: { code: error.code ?? -32603, message: error.message ?? String(error) } });
  }
}

const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", (line) => {
  if (!line.trim()) return;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    return;
  }
  void handle(request);
});
lines.on("close", () => process.exit(0));
