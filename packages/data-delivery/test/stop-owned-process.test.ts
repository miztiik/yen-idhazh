/** Does stopping an owned process also stop its child? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stopOwnedProcess } from "../src/stop-owned-process";

test("reaps the owned process tree", async () => {
  const directory = await mkdtemp(join(tmpdir(), "owned-process-"));
  const marker = join(directory, "child.pid");
  const script = [
    "const { spawn } = require('node:child_process');",
    "const { writeFileSync } = require('node:fs');",
    "const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });",
    "writeFileSync(process.argv[1], String(child.pid));",
    "setInterval(() => {}, 1000);",
  ].join("\n");
  const child = Bun.spawn([process.execPath, "-e", script, marker], {
    stdin: "ignore", stdout: "ignore", stderr: "inherit",
    ...(process.platform === "win32" ? {} : { detached: true }),
  });
  try {
    let descendant: number | undefined;
    const deadline = performance.now() + 30_000;
    while (descendant === undefined && performance.now() < deadline) {
      try {
        descendant = Number(await readFile(marker, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        await sleep(50);
      }
    }
    if (descendant === undefined || !Number.isSafeInteger(descendant) || descendant <= 0) {
      throw new Error("Owned descendant did not report its PID");
    }
    await stopOwnedProcess(child, 30_000);
    await child.exited;
    const stopDeadline = performance.now() + 30_000;
    let alive = true;
    while (alive && performance.now() < stopDeadline) {
      try { process.kill(descendant, 0); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
        alive = false;
      }
      if (alive) await sleep(50);
    }
    expect(alive, `owned descendant ${descendant} must stop`).toBe(false);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      await stopOwnedProcess(child, 30_000);
      await child.exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
}, 120_000);
