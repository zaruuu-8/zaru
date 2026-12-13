import { randomBytes, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

/**
 * Zaru for the phone (Siri Shortcut): «Hey Siri, Zaru» → dictation → POST /ask → the reply is spoken.
 * - off unless the user turns it on; listens on the home network (and Tailscale, if installed);
 * - its own long token, separate from the Claude Code bridge, can be regenerated any time;
 * - one thing only: say something to Zaru, exactly like typing it in the app;
 * - rate-limited, and locks out an address after repeated wrong tokens.
 */

export const PHONE_PORT = 47821;
export const PHONE_FILE = "phone.json";
const MAX_BODY = 200_000;
const PER_MINUTE = 20;
const MAX_FAILURES = 8;
const LOCKOUT_MS = 15 * 60_000;

export type PhoneAsk = (text: string) => Promise<string>;

export interface PhoneEndpoints {
  port: number;
  /** Home network: http://<name>.local:<port> */
  local?: string;
  lan: string[];
  /** Tailscale (100.64.0.0/10) addresses, reachable from anywhere when the phone runs Tailscale too. */
  tailscale: string[];
}

export function phoneEndpoints(port = PHONE_PORT, hostName = os.hostname()): PhoneEndpoints {
  const lan: string[] = [];
  const tailscale: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const address of list ?? []) {
      if (address.family !== "IPv4" || address.internal) continue;
      const [a, b] = address.address.split(".").map(Number);
      if (a === 100 && b! >= 64 && b! <= 127) tailscale.push(`http://${address.address}:${port}`);
      else if (a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31)) lan.push(`http://${address.address}:${port}`);
    }
  }
  const name = hostName.replace(/\.local$/, "");
  return { port, ...(name ? { local: `http://${name}.local:${port}` } : {}), lan, tailscale };
}

function sameToken(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Only private networks may talk to it: home Wi-Fi, Tailscale, this Mac. */
export function privateAddress(remote: string | undefined): boolean {
  const ip = (remote ?? "").replace(/^::ffff:/, "");
  if (ip === "127.0.0.1" || ip === "::1") return true;
  const [a, b] = ip.split(".").map(Number);
  if (a === undefined || Number.isNaN(a)) return /^f[cd]/i.test(ip) || /^fe80:/i.test(ip);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31) || (a === 100 && b! >= 64 && b! <= 127);
}

export class PhoneServer {
  private server: http.Server | undefined;
  private token = "";
  private readonly hits = new Map<string, number[]>();
  private readonly failures = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly userDataPath: string,
    private readonly ask: PhoneAsk,
    private readonly port = PHONE_PORT,
    private readonly host = "0.0.0.0"
  ) {}

  get file(): string {
    return path.join(this.userDataPath, PHONE_FILE);
  }

  get running(): boolean {
    return !!this.server;
  }

  /** The token the Shortcut sends; created once and kept until regenerated. */
  async getToken(): Promise<string> {
    if (this.token) return this.token;
    const saved = await fs
      .readFile(this.file, "utf8")
      .then((raw) => (JSON.parse(raw) as { token?: string }).token)
      .catch(() => undefined);
    if (saved && saved.length >= 32) {
      this.token = saved;
      return saved;
    }
    return this.regenerate();
  }

  async regenerate(): Promise<string> {
    this.token = randomBytes(24).toString("base64url");
    await fs.mkdir(this.userDataPath, { recursive: true });
    await fs.writeFile(this.file, JSON.stringify({ token: this.token, created: new Date().toISOString() }, null, 2), {
      encoding: "utf8",
      mode: 0o600
    });
    await fs.chmod(this.file, 0o600);
    return this.token;
  }

  async start(): Promise<void> {
    if (this.server) return;
    await this.getToken();
    const server = http.createServer((req, res) => void this.handle(req, res));
    // A Siri request waits for Zaru's answer.
    server.requestTimeout = 6 * 60_000;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(this.port, this.host, () => resolve());
    });
    this.server = server;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private allow(ip: string): boolean {
    const now = Date.now();
    const recent = (this.hits.get(ip) ?? []).filter((at) => now - at < 60_000);
    recent.push(now);
    this.hits.set(ip, recent);
    return recent.length <= PER_MINUTE;
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const text = (status: number, body: string) => {
      res.writeHead(status, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
      res.end(body);
    };
    const ip = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    try {
      if (!privateAddress(ip) || req.headers.origin) return text(403, "forbidden");
      const lock = this.failures.get(ip);
      if (lock && lock.until > Date.now()) return text(429, "Слишком много неверных попыток. Подожди 15 минут.");
      if (!this.allow(ip)) return text(429, "Слишком часто. Подожди минуту.");

      const auth = String(req.headers.authorization ?? "");
      const given = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      if (!given || !sameToken(given, await this.getToken())) {
        // A lockout that has run out starts the count again.
        const expired = lock !== undefined && lock.until > 0 && lock.until <= Date.now();
        const count = (expired ? 0 : (lock?.count ?? 0)) + 1;
        this.failures.set(ip, { count, until: count >= MAX_FAILURES ? Date.now() + LOCKOUT_MS : 0 });
        return text(401, "Неверный ключ Zaru. Возьми новый в Настройки → Phone & Siri.");
      }
      this.failures.delete(ip);

      if (req.method === "GET" && req.url === "/ping") return text(200, "Zaru на связи.");
      if (req.method !== "POST" || !req.url?.startsWith("/ask")) return text(404, "not found");

      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += (chunk as Buffer).length;
        if (size > MAX_BODY) return text(413, "Слишком длинно.");
        chunks.push(chunk as Buffer);
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      // Shortcuts may send JSON ({"text": …}) or a plain body.
      let message = raw;
      if (String(req.headers["content-type"] ?? "").includes("json")) {
        try {
          const body = JSON.parse(raw) as { text?: unknown; message?: unknown };
          message = String(body.text ?? body.message ?? "");
        } catch {
          return text(400, "Не понял запрос.");
        }
      }
      message = message.trim();
      if (!message) return text(400, "Я ничего не услышал.");
      return text(200, await this.ask(message));
    } catch (error) {
      return text(500, `Zaru: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
