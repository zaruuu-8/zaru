import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PhoneServer, privateAddress } from "./phoneServer.js";

const dirs: string[] = [];
const servers: PhoneServer[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()));
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function setup() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "zaru-phone-"));
  dirs.push(dir);
  const asked: string[] = [];
  const port = 40000 + Math.floor(Math.random() * 20000);
  const server = new PhoneServer(dir, async (text) => {
    asked.push(text);
    return `ответ: ${text}`;
  }, port, "127.0.0.1");
  servers.push(server);
  await server.start();
  const token = await server.getToken();
  const call = (init: RequestInit & { path?: string } = {}) =>
    fetch(`http://127.0.0.1:${port}${init.path ?? "/ask"}`, { method: "POST", ...init });
  return { dir, server, token, asked, call };
}

describe("PhoneServer", () => {
  it("answers plain and JSON bodies with the right key and keeps the key private", async () => {
    const { dir, token, asked, call } = await setup();
    const plain = await call({ headers: { authorization: `Bearer ${token}` }, body: "какие планы" });
    expect(plain.status).toBe(200);
    expect(await plain.text()).toBe("ответ: какие планы");
    const json = await call({
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "напомни в 9" })
    });
    expect(await json.text()).toBe("ответ: напомни в 9");
    expect(asked).toEqual(["какие планы", "напомни в 9"]);
    const file = path.join(dir, "phone.json");
    expect(JSON.parse(await readFile(file, "utf8")).token).toBe(token);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
  });

  it("refuses a wrong key, browsers and empty text, and locks out guessing", async () => {
    const { token, asked, call } = await setup();
    expect((await call({ body: "x" })).status).toBe(401);
    expect((await call({ headers: { authorization: `Bearer ${token}`, origin: "https://evil.example" }, body: "x" })).status).toBe(403);
    expect((await call({ headers: { authorization: `Bearer ${token}` }, body: "   " })).status).toBe(400);
    for (let i = 0; i < 8; i += 1) await call({ headers: { authorization: "Bearer wrong" }, body: "x" });
    expect((await call({ headers: { authorization: `Bearer ${token}` }, body: "x" })).status).toBe(429);
    expect(asked).toEqual([]);
  });

  it("a new key replaces the old one", async () => {
    const { server, token, call } = await setup();
    const next = await server.regenerate();
    expect(next).not.toBe(token);
    expect((await call({ headers: { authorization: `Bearer ${token}` }, body: "x" })).status).toBe(401);
    expect((await call({ headers: { authorization: `Bearer ${next}` }, body: "x" })).status).toBe(200);
  });

  it("only private networks count as allowed", () => {
    for (const ip of ["192.168.0.5", "10.1.2.3", "172.20.0.1", "100.101.1.2", "::ffff:192.168.1.9", "127.0.0.1"])
      expect(privateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "100.200.1.1", "172.40.0.1", "2a00:1450::1"]) expect(privateAddress(ip)).toBe(false);
  });
});
