import { execFile } from "node:child_process";

/** Secrets live in the macOS Keychain under Zaru's service name, never in the repo or state JSON. */
const SERVICE = "ai.zaru.desktop";
const SECURITY = "/usr/bin/security";

function security(args: string[]): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) =>
    execFile(SECURITY, args, { timeout: 10_000 }, (error, stdout) =>
      resolve({ ok: !error, stdout: String(stdout ?? "") })
    )
  );
}

export async function readSecret(account: string): Promise<string | undefined> {
  if (process.platform !== "darwin") return undefined;
  const result = await security(["find-generic-password", "-s", SERVICE, "-a", account, "-w"]);
  const value = result.ok ? result.stdout.trim() : "";
  return value || undefined;
}

export async function writeSecret(account: string, value: string): Promise<void> {
  if (process.platform !== "darwin") throw new Error("The Keychain is only available on macOS.");
  const result = await security(["add-generic-password", "-U", "-s", SERVICE, "-a", account, "-w", value]);
  if (!result.ok) throw new Error("Could not save to the Keychain.");
}

export async function deleteSecret(account: string): Promise<void> {
  if (process.platform !== "darwin") return;
  await security(["delete-generic-password", "-s", SERVICE, "-a", account]);
}
