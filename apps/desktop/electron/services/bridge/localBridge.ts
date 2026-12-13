import { randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";

/**
 * A door into the running Zaru for local tools (the Claude Code MCP server):
 * - listens on 127.0.0.1 only, on a random port;
 * - every request needs the token from <userData>/bridge.json (readable by this user only);
 * - requests from web pages are refused (no Origin header allowed, Host must be loopback),
 *   so a site open in a browser cannot reach it.
 */

export const BRIDGE_FILE = "bridge.json";
const MAX_BODY = 1_000_000;

export interface BridgeInfo {
  port: number;
  token: string;
  pid: number;
  started: string;
}

export type BridgeHandler = (tool: string, args: Record<string, unknown>) => Promise<string>;

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function reply(res: http.ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

export class LocalBridge {
  private server: http.Server | undefined;
  private info: BridgeInfo | undefined;

  constructor(
    private readonly userDataPath: string,
    private readonly handler: BridgeHandler
  ) {}

  get file(): string {
    return path.join(this.userDataPath, BRIDGE_FILE);
  }

  async start(): Promise<BridgeInfo> {
    if (this.info) return this.info;
    const token = randomBytes(32).toString("hex");
    const server = http.createServer((req, res) => void this.handle(req, res, token));
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.server = server;
    const port = (server.address() as AddressInfo).port;
    this.info = { port, token, pid: process.pid, started: new Date().toISOString() };
    await fs.mkdir(this.userDataPath, { recursive: true });
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(this.info, null, 2), { encoding: "utf8", mode: 0o600 });
    await fs.rename(tmp, this.file);
    await fs.chmod(this.file, 0o600);
    return this.info;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.info = undefined;
    await fs.rm(this.file, { force: true }).catch(() => undefined);
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse, token: string): Promise<void> {
    try {
      const host = String(req.headers.host ?? "");
      if (req.headers.origin || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
        return reply(res, 403, { error: "forbidden" });
      }
      const auth = String(req.headers.authorization ?? "");
      if (!auth.startsWith("Bearer ") || !sameToken(auth.slice(7), token)) return reply(res, 401, { error: "unauthorized" });
      if (req.method === "GET" && req.url === "/health") return reply(res, 200, { ok: true });
      if (req.method !== "POST" || req.url !== "/tool") return reply(res, 404, { error: "not found" });

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) return reply(res, 413, { error: "too large" });
        chunks.push(chunk as Buffer);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as { tool?: unknown; args?: unknown };
      if (typeof body.tool !== "string") return reply(res, 400, { error: "tool missing" });
      const args = body.args && typeof body.args === "object" ? (body.args as Record<string, unknown>) : {};
      const text = await this.handler(body.tool, args);
      return reply(res, 200, { text });
    } catch (error) {
      return reply(res, 500, { error: error instanceof Error ? error.message : String(error) });
    }
  }
}
