/** Supervise only the native child launched for this task. */
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import { endianness } from "node:os";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import { nativeModelReady, readNativeModel, requireNativeModelIdentity } from "./read-native-model";
import type { NativeModelOrigin, NativeProbePath } from "./read-native-model";

// Preserve the previous native owner's independent kernel, probe and shutdown bounds.
const KERNEL_BYTES = 1 << 20;
const PROBE_MS = 2_000;
const POLL_MS = 200;
const TERM_MS = 10_000;
const KILL_MS = 5_000;
const METRICS_MS = 30_000;

export type NativeModelEvent = "started" | "ready" | "stopped" | "failed";
export type NativeModelFault = "STARTUP_FAILED" | "CHILD_EXITED" | "CLEANUP_FAILED";
export type NativeModelLifetime = {
  signal: AbortSignal;
  startedAt: string;
  assertOwned: () => void;
  read: (path: NativeProbePath, timeoutMs: number, maxBytes?: number) => Promise<string | null>;
  scrape: () => Promise<string | null>;
  pin: { pid: number; start_ticks: string };
};

function listeners(pid: number | "self", port: number) {
  return (["tcp", "tcp6"] as const).flatMap(table => {
    const fd = openSync(`/proc/${pid}/net/${table}`, "r");
    const buffer = Buffer.allocUnsafe(KERNEL_BYTES + 1);
    let length = 0;
    try {
      while (length < buffer.length) {
        const size = readSync(fd, buffer, length, buffer.length - length, null);
        if (size === 0) break;
        length += size;
      }
    } finally {
      closeSync(fd);
    }
    if (length > KERNEL_BYTES) throw new Error("Native listener evidence exceeded its limit");
    return buffer.toString("ascii", 0, length).split("\n").slice(1).flatMap(line => {
      const fields = line.trim().split(/\s+/);
      const [address, portHex] = fields[1]?.split(":") ?? [];
      return fields[3] === "0A" && Number.parseInt(portHex ?? "", 16) === port
        ? [{ table, address, inode: fields[9] }] : [];
    });
  });
}

function ownsListener(pid: number, ticks: string, origin: NativeModelOrigin) {
  const little = endianness() === "LE";
  const [table, address] = origin.host === "127.0.0.1"
    ? ["tcp", little ? "0100007F" : "7F000001"]
    : ["tcp6", little ? "00000000000000000000000001000000" : "00000000000000000000000000000001"];
  try {
    if (readProcessIdentity(pid, KERNEL_BYTES, {}).value?.start_ticks !== ticks) return false;
    const bound = listeners(pid, origin.port);
    const [entry] = bound;
    if (bound.length !== 1 || entry?.table !== table || entry.address !== address || !/^[1-9]\d*$/.test(entry.inode ?? "")) {
      return false;
    }
    // The inode must appear in the retained child's own descriptors, not merely in its network namespace.
    const expected = `socket:[${entry.inode}]`;
    const found = readdirSync(`/proc/${pid}/fd`).some(fd => {
      try { return readlinkSync(`/proc/${pid}/fd/${fd}`) === expected; }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
        throw error;
      }
    });
    return found && readProcessIdentity(pid, KERNEL_BYTES, {}).value?.start_ticks === ticks;
  } catch (error) {
    if (["ENOENT", "ESRCH"].includes((error as NodeJS.ErrnoException).code ?? "")) return false;
    throw error;
  }
}

function emit(action: NativeModelEvent, code: NativeModelFault | null = null) {
  try {
    writeEventLine({
      specversion: "1.0", id: randomUUID(), source: "/llama-server", type: `llama-server.llama.${action}`,
      time: new Date().toISOString(), datacontenttype: "application/json",
      data: { component: "llama", action, level: code === null ? "INFO" : "ERROR", code },
    });
  } catch {
    // A closed log must not leave a child running or mask a work failure.
  }
}

async function raiseMemlock(task: string, signal: AbortSignal) {
  const sudo = Bun.which("sudo");
  const prlimit = Bun.which("prlimit");
  try {
    if (sudo !== null && prlimit !== null && await Bun.spawn(
      [sudo, "-n", prlimit, "--memlock=unlimited", "--pid", String(process.pid)],
      { env: {}, stdin: "ignore", stdout: "ignore", stderr: "ignore", signal },
    ).exited === 0) return;
  } catch {
    // Failure to change the limit does not change the configured launch flags.
  }
  signal.throwIfAborted();
  writeLogLine(`::warning title=${task} native model::Could not raise the locked-memory limit`);
}

function parentBoundCommand(task: string, command: [string, ...string[]]) {
  const setpriv = Bun.which("setpriv");
  const bash = Bun.which("bash");
  if (process.platform !== "linux" || setpriv === null || bash === null) {
    throw new Error(`${task} native ownership requires Linux setpriv and bash`);
  }
  // setpriv arms the signal first; the same PID rechecks its parent before exec to close the startup race.
  return [
    setpriv, "--pdeathsig=KILL", "--", bash, "-c", 'test "$PPID" = "$1" || exit 1; shift; exec "$@"',
    `${task.toLowerCase()}-native`, String(process.pid), ...command,
  ];
}

type Child = ReturnType<typeof Bun.spawn<"ignore", "ignore", "ignore">>;
const hasExited = (child: Child) => child.exitCode !== null || child.signalCode !== null;

async function waitForExit(child: Child, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      child.exited.then(() => true),
      new Promise<false>(resolve => { timer = setTimeout(() => resolve(false), ms); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function reapChild(child: Child, shutdownMs: number, forceMs: number) {
  if (hasExited(child)) { await child.exited; return false; }
  child.kill("SIGTERM");
  if (await waitForExit(child, shutdownMs)) return false;
  child.kill("SIGKILL");
  if (!(await waitForExit(child, forceMs))) throw new Error("Owned native child could not be reaped");
  return true;
}

export async function withOwnedNativeModel(input: {
  task: string;
  command: [string, ...string[]]; origin: NativeModelOrigin; weights: string; alias: string;
  preambleMs: number; signal: AbortSignal;
  prepareMemory?: boolean | undefined;
  probeMs?: number | undefined;
  pollMs?: number | undefined;
  metricsMs?: number | undefined;
  shutdownMs?: number | undefined;
  forceMs?: number | undefined;
  observe?: ((event: NativeModelEvent, fault?: NativeModelFault) => void) | undefined;
  work: (model: NativeModelLifetime) => Promise<number>;
}) {
  const { task, command, origin, weights, alias, signal } = input;
  const observe = input.observe ?? emit;
  let child: Child | undefined;
  let ready = false;
  let closing = false;
  let failed = false;
  let result: number | undefined;
  const exit = new AbortController();
  const workSignal = AbortSignal.any([signal, exit.signal]);
  try {
    if (input.preambleMs <= 0) throw new Error(`${task} model readiness needs a positive preamble`);
    workSignal.throwIfAborted();
    const argv = parentBoundCommand(task, command);
    if (listeners("self", origin.port).length !== 0) throw new Error(`${task} model port already has a listener`);
    if (input.prepareMemory !== false) await raiseMemlock(task, workSignal);
    const startedAt = new Date().toISOString();
    const deadline = performance.now() + input.preambleMs;
    // Only the verified libraries reach the child. In particular no LLAMA_ARG_*, loader or Bash overrides are inherited.
    const owned = Bun.spawn(argv, {
      env: { LD_LIBRARY_PATH: dirname(command[0]) }, stdin: "ignore", stdout: "ignore", stderr: "ignore",
    });
    child = owned;
    void owned.exited.then(() => {
      if (!closing) exit.abort(new Error("Owned native model exited before shutdown"));
    });
    observe("started");
    const ticks = readProcessIdentity(owned.pid, KERNEL_BYTES, {}).value?.start_ticks;
    if (ticks === undefined) throw new Error("Native model process start ticks could not be verified");
    const owns = () => !hasExited(owned) && ownsListener(owned.pid, ticks, origin);
    const assertOwned = () => {
      workSignal.throwIfAborted();
      if (!owns()) throw new Error("The verified native model no longer owns the loopback listener");
    };
    async function read(path: NativeProbePath, timeout: number, maxBytes?: number) {
      assertOwned();
      const body = await readNativeModel(origin, path, timeout, workSignal, maxBytes);
      assertOwned();
      return body;
    }
    const remaining = () => Math.max(0, Math.floor(deadline - performance.now()));
    const probeMs = input.probeMs ?? PROBE_MS;
    while (remaining() > 0) {
      workSignal.throwIfAborted();
      if (owns() && nativeModelReady(await read("/health", Math.min(remaining(), probeMs))) && remaining() > 0) {
        const props = await read("/props", Math.min(remaining(), probeMs));
        if (props !== null) {
          requireNativeModelIdentity(props, weights, alias);
          ready = remaining() > 0;
          break;
        }
      }
      await sleep(Math.min(input.pollMs ?? POLL_MS, remaining()), undefined, { signal: workSignal });
    }
    if (!ready) throw new Error(`Native model did not prove readiness within the ${task} preamble`);
    observe("ready");
    result = await input.work({
      signal: workSignal, startedAt, assertOwned, read,
      scrape: () => read("/metrics", input.metricsMs ?? METRICS_MS),
      pin: { pid: owned.pid, start_ticks: ticks },
    });
    if (result === 0) workSignal.throwIfAborted();
    return result;
  } catch (error) {
    failed = true;
    if (!ready) observe("failed", "STARTUP_FAILED");
    throw error;
  } finally {
    if (child !== undefined) {
      closing = true;
      const early = hasExited(child);
      let code: NativeModelFault = "CLEANUP_FAILED";
      try {
        const forced = await reapChild(child, input.shutdownMs ?? TERM_MS, input.forceMs ?? KILL_MS);
        if (ready && early) {
          code = "CHILD_EXITED";
          throw new Error("Owned native model exited before shutdown");
        }
        if (!forced && ready && child.exitCode !== 0 && child.signalCode !== "SIGTERM") {
          throw new Error("Owned native model did not stop cleanly");
        }
        if (forced) observe(ready ? "stopped" : "failed", "CLEANUP_FAILED");
        else if (ready) observe("stopped");
      } catch (error) {
        observe("failed", code);
        if (!failed && (result === undefined || result === 0)) throw error;
      }
    }
  }
}
