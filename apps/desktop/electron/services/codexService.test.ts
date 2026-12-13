import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CodexService } from "./codexService.js";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  delete process.env.ZARU_CODEX_TEST_ARGS;
});

describe("Codex task lifecycle", () => {
  it("plans read-only, redacts output, and edits only after approval", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-codex-"));
    roots.push(root);
    const executable = path.join(root, "fake-codex.sh");
    const argsLog = path.join(root, "args.log");
    process.env.ZARU_CODEX_TEST_ARGS = argsLog;
    await fs.writeFile(
      executable,
      `#!/bin/sh\nprintf '%s\\n' "$*" >> "$ZARU_CODEX_TEST_ARGS"\ncase " $* " in\n  *" --approve-for-me "*) printf 'approved edit\\n' > "$PWD/approved.txt" ;;\nesac\nprintf '%s\\n' '{"item":{"text":"Plan ready token=secret-value"}}'\n`,
      { mode: 0o755 }
    );
    const service = new CodexService(executable);
    const onEvent = vi.fn();
    service.setEventListener(onEvent);

    const planned = await service.create(root, "Make a safe change", [root]);
    expect(planned.phase).toBe("waitingForApproval");
    expect(planned.plan).toContain("[redacted]");
    await expect(fs.stat(path.join(root, "approved.txt"))).rejects.toThrow();

    const completed = await service.approve(planned.id, true);
    expect(completed.phase).toBe("completed");
    expect(await fs.readFile(path.join(root, "approved.txt"), "utf8")).toBe("approved edit\n");
    const args = await fs.readFile(argsLog, "utf8");
    expect(args).toContain("--sandbox read-only");
    expect(args).toContain("--approve-for-me");
    expect(args).not.toContain("--sandbox workspace-write");
    expect(args).not.toContain("dangerously-bypass");
    expect(onEvent).toHaveBeenCalled();
    expect(onEvent.mock.calls.map(([event]) => event.summary).join(" ")).not.toContain(
      "secret-value"
    );
  });

  it("rejects unapproved workspaces", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "zaru-codex-denied-"));
    roots.push(root);
    await expect(new CodexService("/bin/false").create(root, "test", [])).rejects.toMatchObject({
      code: "PERMISSION_DENIED"
    });
  });
});
