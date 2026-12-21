/** How does the caller start, poll readiness for, and cleanly stop both standalone API processes? */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import {
  GLINER_HEALTH_PATH,
  GlinerHealthSchema,
  type GlinerHealth,
} from "./contracts/gliner-wire.schema";
import {
  SPACY_HEALTH_PATH,
  SpacyHealthSchema,
  type SpacyHealth,
  type SpacyListenerSettingsSchema,
} from "./contracts/spacy-wire.schema";
import type { z } from "zod";

export type ListenerBounds = z.infer<typeof SpacyListenerSettingsSchema>;

// Process-supervision cadence constants, not model or report settings.
export const READINESS_POLL_MS = 100;
export const STARTUP_TIMEOUT_MULTIPLIER = 4;
export const EXIT_GRACE_MS = 5_000;

export interface ProviderCommandSpec {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env?: Record<string, string | undefined>;
}

export interface SupervisedProcess {
  readonly providerLabel: "spaCy" | "GLiNER";
  readonly pid: number;
  readonly stderr: ReadableStream<Uint8Array>;
  readonly exited: Promise<{ exitCode: number | null; signalCode: NodeJS.Signals | null }>;
  isRunning(): boolean;
  sendSignal(signal: NodeJS.Signals): void;
}

export function resolveUvPythonCommand(
  root: string,
  projectRelativePath: string,
  moduleName: string,
): ProviderCommandSpec {
  const executable = execFileSync(
    "uv",
    [
      "run",
      "--project",
      join(root, projectRelativePath),
      "--no-sync",
      "python",
      "-c",
      "import sys; print(sys.executable)",
    ],
    { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  if (!executable) {
    throw new Error(`Could not resolve Python executable for ${projectRelativePath}.`);
  }
  return {
    executable,
    args: ["-m", moduleName, "--root", root],
    cwd: root,
  };
}

export function requireDistinctListeners(
  spacy: ListenerBounds,
  gliner: ListenerBounds,
): void {
  if (spacy.host === gliner.host && spacy.port === gliner.port) {
    throw new Error("Standalone spaCy and GLiNER listeners must not share the same host and port.");
  }
}

export function startProviderProcess(
  providerLabel: "spaCy" | "GLiNER",
  spec: ProviderCommandSpec,
): SupervisedProcess {
  const child: ChildProcess = spawn(spec.executable, [...spec.args], {
    cwd: spec.cwd,
    env: spec.env ? { ...process.env, ...spec.env } : process.env,
    stdio: ["ignore", "ignore", "pipe"],
    detached: process.platform !== "win32",
  });
  if (child.pid === undefined || child.stderr === null) {
    throw new Error(`The ${providerLabel} API process could not be started.`);
  }
  const pid = child.pid;
  const childStderr = child.stderr;
  const stderr = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      childStderr.on("data", (chunk: Buffer | Uint8Array) => {
        if (!closed) {
          controller.enqueue(
            new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength),
          );
        }
      });
      childStderr.once("end", () => {
        if (!closed) {
          closed = true;
          controller.close();
        }
      });
      childStderr.once("error", error => {
        if (!closed) {
          closed = true;
          controller.error(error);
        }
      });
    },
    cancel() {
      childStderr.destroy();
    },
  });
  let settled = false;
  const exited = new Promise<{ exitCode: number | null; signalCode: NodeJS.Signals | null }>(
    (resolve, reject) => {
      child.once("error", error => {
        settled = true;
        reject(error);
      });
      child.once("exit", (exitCode, signalCode) => {
        settled = true;
        resolve({ exitCode, signalCode });
      });
    },
  );
  void exited.catch(() => {});

  return {
    providerLabel,
    pid,
    stderr,
    exited,
    isRunning(): boolean {
      return !settled && child.exitCode === null && child.signalCode === null;
    },
    sendSignal(signal: NodeJS.Signals): void {
      if (process.platform !== "win32") {
        process.kill(-pid, signal);
      } else {
        child.kill(signal);
      }
    },
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export async function waitForProviderHealth<HealthT extends { status: string }>(
  proc: SupervisedProcess,
  listener: ListenerBounds,
  healthPath: string,
  parseHealth: (payload: unknown) => HealthT,
): Promise<HealthT | null> {
  const url = `http://${listener.host}:${listener.port}${healthPath}`;
  const deadline = Date.now() + listener.shutdown_timeout_ms * STARTUP_TIMEOUT_MULTIPLIER;
  while (Date.now() < deadline && proc.isRunning()) {
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "error",
        signal: AbortSignal.timeout(listener.body_read_timeout_ms),
      });
      const payload: unknown = await response.json();
      const candidate = parseHealth(payload);
      if (response.status === 200 && candidate.status === "ready") {
        return candidate;
      }
    } catch {
      // Keep polling until ready, child exit, or bounded startup deadline.
    }
    await sleep(READINESS_POLL_MS);
  }
  return null;
}

export async function waitForSpacyHealth(
  proc: SupervisedProcess,
  listener: ListenerBounds,
): Promise<SpacyHealth | null> {
  return waitForProviderHealth(proc, listener, SPACY_HEALTH_PATH, raw =>
    SpacyHealthSchema.parse(raw),
  );
}

export async function waitForGlinerHealth(
  proc: SupervisedProcess,
  listener: ListenerBounds,
): Promise<GlinerHealth | null> {
  return waitForProviderHealth(proc, listener, GLINER_HEALTH_PATH, raw =>
    GlinerHealthSchema.parse(raw),
  );
}

async function waitWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function stopProviderProcess(
  proc: SupervisedProcess,
  listener: ListenerBounds,
): Promise<void> {
  if (!proc.isRunning()) {
    throw new Error(`The ${proc.providerLabel} API process exited before cleanup.`);
  }
  try {
    proc.sendSignal("SIGTERM");
  } catch {
    throw new Error(`The ${proc.providerLabel} API process exited before cleanup.`);
  }
  let outcome: { exitCode: number | null; signalCode: NodeJS.Signals | null };
  try {
    outcome = await waitWithTimeout(proc.exited, listener.shutdown_timeout_ms + EXIT_GRACE_MS);
  } catch {
    try {
      proc.sendSignal("SIGKILL");
    } catch {
      // Process may have exited immediately after timeout.
    }
    try {
      await waitWithTimeout(proc.exited, EXIT_GRACE_MS);
    } catch {
      throw new Error(`The ${proc.providerLabel} API process could not be stopped.`);
    }
    throw new Error(`The ${proc.providerLabel} API process required forced shutdown.`);
  }
  if (outcome.exitCode !== 0 && outcome.signalCode !== "SIGTERM") {
    throw new Error(`The ${proc.providerLabel} API process exited unexpectedly during cleanup.`);
  }
}
