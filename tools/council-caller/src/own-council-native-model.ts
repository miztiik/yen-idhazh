/** Supervise only the native child launched for this Council cell. */
import { randomUUID } from "node:crypto";
import { closeSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import { endianness } from "node:os";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import type { CouncilModelPreset } from "./bind-council-model";
import { nativeModelReady, readCouncilNativeModel, requireNativeModelIdentity } from "./read-council-native-model";
import type { CouncilNativeOrigin } from "./read-council-native-model";

// Preserve the previous native owner's independent kernel, probe and shutdown bounds.
const KERNEL_BYTES = 1 << 20;
const PROBE_MS = 2_000;
const POLL_MS = 200;
const TERM_MS = 10_000;
const KILL_MS = 5_000;
const METRICS_MS = 30_000;

export function councilNativeCommand(binary: string, paths: readonly string[], preset: CouncilModelPreset, origin: CouncilNativeOrigin) {
  const weights = paths[0];
  if (weights === undefined || paths.length !== 1 + preset.companion_files.length) {
    throw new Error("Native launch requires all verified weights and companions");
  }
  return [
    binary, "--model", weights, "--alias", preset.id, "--no-context-shift", "--port", String(origin.port),
    ...Object.entries(preset.server).flatMap(([flag, value]) =>
      value === null ? [flag] : [flag, typeof value === "boolean" ? value ? "True" : "False" : String(value)]),
    ...preset.companion_files.flatMap(({ flag }, index) => flag == null ? [] : [flag, paths[index + 1]!]),
    "--host", origin.host,
  ] as [string, ...string[]];
}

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

function ownsListener(pid: number, ticks: string, origin: CouncilNativeOrigin) {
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

function emit(action: "started" | "ready" | "stopped" | "failed", code: "STARTUP_FAILED" | "CHILD_EXITED" | "CLEANUP_FAILED" | null = null) {
  try {
    process.stderr.write(`${JSON.stringify({
      specversion: "1.0", id: randomUUID(), source: "/llama-server", type: `llama-server.llama.${action}`,
      time: new Date().toISOString(), datacontenttype: "application/json",
      data: { component: "llama", action, level: code === null ? "INFO" : "ERROR", code },
    })}\n`);
  } catch {
    // A closed log must not leave a child running or mask a work failure.
  }
}

async function raiseMemlock(signal: AbortSignal) {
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
  console.error("::warning title=Council native model::Could not raise the locked-memory limit");
}

function parentBoundCommand(command: [string, ...string[]]) {
  const setpriv = Bun.which("setpriv");
  const bash = Bun.which("bash");
  if (process.platform !== "linux" || setpriv === null || bash === null) {
    throw new Error("Council native ownership requires Linux setpriv and bash");
  }
  // setpriv arms the signal first; the same PID rechecks its parent before exec to close the startup race.
  return [
    setpriv, "--pdeathsig=KILL", "--", bash, "-c", 'test "$PPID" = "$1" || exit 1; shift; exec "$@"',
    "council-native", String(process.pid), ...command,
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

async function reapChild(child: Child) {
  if (hasExited(child)) { await child.exited; return false; }
  child.kill("SIGTERM");
  if (await waitForExit(child, TERM_MS)) return false;
  child.kill("SIGKILL");
  if (!(await waitForExit(child, KILL_MS))) throw new Error("Owned native child could not be reaped");
  return true;
}

export async function withOwnedCouncilNativeModel(input: {
  command: [string, ...string[]]; origin: CouncilNativeOrigin; weights: string; alias: string;
  preambleMs: number; signal: AbortSignal;
  work: (model: {
    signal: AbortSignal; startedAt: string; assertOwned: () => void; scrape: () => Promise<string | null>;
    pin: { pid: number; start_ticks: string };
  }) => Promise<number>;
}) {
  const { command, origin, weights, alias, signal } = input;
  let child: Child | undefined;
  let ready = false;
  let closing = false;
  let failed = false;
  let result: number | undefined;
  const exit = new AbortController();
  const workSignal = AbortSignal.any([signal, exit.signal]);
  try {
    if (input.preambleMs <= 0) throw new Error("Council model readiness needs a positive preamble");
    workSignal.throwIfAborted();
    const argv = parentBoundCommand(command);
    if (listeners("self", origin.port).length !== 0) throw new Error("Council model port already has a listener");
    await raiseMemlock(workSignal);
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
    emit("started");
    const ticks = readProcessIdentity(owned.pid, KERNEL_BYTES, {}).value?.start_ticks;
    if (ticks === undefined) throw new Error("Native model process start ticks could not be verified");
    const owns = () => !hasExited(owned) && ownsListener(owned.pid, ticks, origin);
    const assertOwned = () => {
      workSignal.throwIfAborted();
      if (!owns()) throw new Error("The verified native model no longer owns the loopback listener");
    };
    async function read(path: "/health" | "/props" | "/metrics", timeout: number) {
      assertOwned();
      const body = await readCouncilNativeModel(origin, path, timeout, workSignal);
      assertOwned();
      return body;
    }
    const remaining = () => Math.max(0, Math.floor(deadline - performance.now()));
    while (remaining() > 0) {
      workSignal.throwIfAborted();
      if (owns() && nativeModelReady(await read("/health", Math.min(remaining(), PROBE_MS))) && remaining() > 0) {
        const props = await read("/props", Math.min(remaining(), PROBE_MS));
        if (props !== null) {
          requireNativeModelIdentity(props, weights, alias);
          ready = remaining() > 0;
          break;
        }
      }
      await sleep(Math.min(POLL_MS, remaining()), undefined, { signal: workSignal });
    }
    if (!ready) throw new Error("Native model did not prove readiness within the Council preamble");
    emit("ready");
    result = await input.work({
      signal: workSignal, startedAt, assertOwned, scrape: () => read("/metrics", METRICS_MS),
      pin: { pid: owned.pid, start_ticks: ticks },
    });
    if (result === 0) workSignal.throwIfAborted();
    return result;
  } catch (error) {
    failed = true;
    if (!ready) emit("failed", "STARTUP_FAILED");
    throw error;
  } finally {
    if (child !== undefined) {
      closing = true;
      const early = hasExited(child);
      let code: "CHILD_EXITED" | "CLEANUP_FAILED" = "CLEANUP_FAILED";
      try {
        const forced = await reapChild(child);
        if (ready && early) {
          code = "CHILD_EXITED";
          throw new Error("Owned native model exited before shutdown");
        }
        if (forced || (ready && child.exitCode !== 0 && child.signalCode !== "SIGTERM")) {
          throw new Error("Owned native model did not stop cleanly");
        }
        if (ready) emit("stopped");
      } catch (error) {
        emit("failed", code);
        if (!failed && (result === undefined || result === 0)) throw error;
      }
    }
  }
}
