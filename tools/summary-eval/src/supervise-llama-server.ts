/** How does the generation phase launch, verify socket ownership for, log, and reap its owned llama-server process? */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import net from "node:net";
import { endianness } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { callLocalJsonApi } from "./call-local-http";
import {
  LoadedModelSchema,
  ServerOutcomeSchema,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type { LoadedModel, PreparedRun, RunIdentity, ServerOutcome } from "./contracts/summary-eval-artifacts.schema";
import type { LoggingSettings, WorkflowSettings } from "./contracts/workflow-settings.schema";
import { verifyDeclaredModelWeights } from "./prepare-llama-assets";
import { buildLlamaServerArgv } from "./select-evaluation-model";
import type { SelectedEvaluationModel } from "./select-evaluation-model";

const LOG_SEVERITY: Record<LoggingSettings["level"], number> = {
  DEBUG: 10,
  INFO: 20,
  WARNING: 30,
  ERROR: 40,
  CRITICAL: 50,
};

const NativeHealthResponseSchema = z.union([
  z.object({ status: z.literal("ok") }),
  z.object({ error: z.unknown() }),
]);

const NativePropsResponseSchema = z.object({
  model_path: z.string().min(1),
  model_alias: z.string().min(1),
});

export interface LlamaCommandOverride {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly env?: Record<string, string | undefined>;
  readonly skipPortOwnerKernelCheck?: boolean;
  readonly skipWeightDigestCheck?: boolean;
}

class NativeLlamaLog {
  readonly filename: string;
  available = false;
  private readonly filePath: string;

  constructor(directory: string, run: RunIdentity, private readonly logging: LoggingSettings) {
    const day = run.started_at.slice(0, 10).replaceAll("-", "_");
    this.filename = `llama-server_${day}_${run.run_id}_${run.attempt}.log`;
    this.filePath = join(directory, this.filename);
    try {
      mkdirSync(directory, { recursive: true });
      const fd = openSync(this.filePath, "a");
      closeSync(fd);
      this.available = true;
    } catch {
      this.available = false;
    }
  }

  emit(
    action: "started" | "ready" | "stopped" | "failed",
    level: "INFO" | "ERROR",
    extra?: { code?: string; duration_ms?: number },
  ): void {
    if (LOG_SEVERITY[level] < LOG_SEVERITY[this.logging.level]) return;
    const envelope = {
      specversion: "1.0",
      id: randomUUID(),
      source: "/llama-server",
      type: `llama-server.llama.${action}`,
      time: new Date().toISOString(),
      datacontenttype: "application/json",
      data: {
        component: "llama",
        action,
        level,
        code: extra?.code ?? null,
        duration_ms: extra?.duration_ms ?? null,
      },
    };
    const line = `${JSON.stringify(envelope)}\n`;
    if (Buffer.byteLength(line, "utf8") > this.logging.max_event_bytes) {
      return;
    }
    process.stderr.write(line);
    if (this.available) {
      try {
        appendFileSync(this.filePath, line, "utf8");
      } catch {
        this.available = false;
      }
    }
  }
}

async function assertLoopbackPortUnbound(host: "127.0.0.1" | "::1", port: number): Promise<void> {
  await new Promise<void>((resolvePromise, rejectPromise) => {
    const probe = net.createServer();
    probe.once("error", rejectPromise);
    probe.listen({ host, port, exclusive: true }, () => {
      probe.close(err => (err ? rejectPromise(err) : resolvePromise()));
    });
  });
}

function wrapLinuxParentDeathCommand(command: [string, ...string[]]): [string, ...string[]] {
  const setpriv = Bun.which("setpriv");
  const bash = Bun.which("bash");
  if (process.platform !== "linux" || setpriv === null || bash === null) {
    throw new Error("Native llama-server ownership requires Linux setpriv and bash");
  }
  return [
    setpriv,
    "--pdeathsig=KILL",
    "--",
    bash,
    "-c",
    'test "$PPID" = "$1" || exit 1; shift; exec "$@"',
    "summary-eval-llama",
    String(process.pid),
    ...command,
  ];
}

function linuxProcessOwnsPort(pid: number, port: number, maxBytes: number): boolean {
  const socketInodes = new Set<string>();
  for (const fdEntry of readdirSync(`/proc/${pid}/fd`)) {
    try {
      const link = readlinkSync(`/proc/${pid}/fd/${fdEntry}`);
      if (link.startsWith("socket:[") && link.endsWith("]")) {
        socketInodes.add(link.slice(8, -1));
      }
    } catch {
      // File descriptor may close concurrently during startup.
    }
  }
  const _little = endianness() === "LE";
  void _little;
  for (const table of ["tcp", "tcp6"] as const) {
    const fd = openSync(`/proc/${pid}/net/${table}`, "r");
    const buf = Buffer.allocUnsafe(maxBytes + 1);
    let len = 0;
    try {
      while (len < buf.length) {
        const read = readSync(fd, buf, len, buf.length - len, null);
        if (read === 0) break;
        len += read;
      }
    } finally {
      closeSync(fd);
    }
    if (len > maxBytes) {
      throw new WorkflowError("RESPONSE_TOO_LARGE", "health", "llama");
    }
    const rows = buf.toString("ascii", 0, len).split("\n").slice(1);
    for (const row of rows) {
      const fields = row.trim().split(/\s+/);
      if (fields.length <= 9 || fields[3] !== "0A") continue;
      const localAddr = fields[1] ?? "";
      const colonIdx = localAddr.lastIndexOf(":");
      if (colonIdx < 0) continue;
      const rowPort = Number.parseInt(localAddr.slice(colonIdx + 1), 16);
      if (rowPort === port && socketInodes.has(fields[9]!)) {
        return true;
      }
    }
  }
  return false;
}

export class SupervisedLlamaServer {
  private child: ChildProcess | null = null;
  private exitedPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }> | null = null;
  private exitObserved = false;
  private exitCode: number | null = null;
  private exitSignal: NodeJS.Signals | null = null;
  private readonly log: NativeLlamaLog;
  private readonly startedAtMs = performance.now();
  loaded: LoadedModel | null = null;
  startup: "not_started" | "ready" | "failed" = "not_started";
  startupMs: number | null = null;
  shutdown: "not_started" | "stopped" | "forced" | "failed" = "not_started";
  errorCode: string | null = null;
  cleanupErrorCode: string | null = null;

  constructor(
    private readonly root: string,
    prepared: PreparedRun,
    private readonly selected: SelectedEvaluationModel,
    private readonly settings: WorkflowSettings,
    private readonly commandOverride?: LlamaCommandOverride,
  ) {
    this.log = new NativeLlamaLog(
      join(root, settings.native_log_directory),
      prepared.run,
      settings.native_logging,
    );
  }

  async start(signal?: AbortSignal): Promise<void> {
    try {
      await assertLoopbackPortUnbound(this.selected.native.host, this.selected.native.port);
      if (!this.commandOverride?.skipWeightDigestCheck) {
        await verifyDeclaredModelWeights(
          this.root,
          this.selected,
          signal ?? new AbortController().signal,
        );
      }
      const weightsRel = `backend/models/${this.selected.identity.filename}`;
      let executable: string;
      let args: readonly string[];
      let cwd = this.root;
      let spawnEnv: NodeJS.ProcessEnv = { ...process.env, LD_LIBRARY_PATH: "backend/bin" };

      if (this.commandOverride !== undefined) {
        executable = this.commandOverride.executable;
        args = this.commandOverride.args;
        cwd = this.commandOverride.cwd ?? this.root;
        if (this.commandOverride.env !== undefined) {
          spawnEnv = { ...process.env, ...this.commandOverride.env };
        }
      } else {
        const rawArgv = buildLlamaServerArgv(
          join(this.root, "backend", "bin", "llama-server"),
          weightsRel,
          this.selected,
          this.settings.native_quiet_flags,
        );
        const wrapped = wrapLinuxParentDeathCommand(rawArgv);
        executable = wrapped[0];
        args = wrapped.slice(1);
      }

      this.log.emit("started", "INFO");
      const proc = spawn(executable, [...args], {
        cwd,
        env: spawnEnv,
        stdio: ["ignore", "ignore", "ignore"],
      });
      if (proc.pid === undefined) {
        throw new Error("Failed to spawn llama-server");
      }
      this.child = proc;
      this.exitedPromise = new Promise(resolveExit => {
        proc.once("exit", (code, sig) => {
          this.exitObserved = true;
          this.exitCode = code;
          this.exitSignal = sig;
          resolveExit({ code, signal: sig });
        });
        proc.once("error", () => {
          this.exitObserved = true;
          resolveExit({ code: 1, signal: null });
        });
      });
    } catch {
      this.startup = "failed";
      this.errorCode = "STARTUP_FAILED";
      throw new WorkflowError("STARTUP_FAILED", "startup", "llama");
    }
  }

  assertAlive(phase: "health" | "generation" = "generation"): void {
    if (this.child === null || this.exitObserved || this.child.exitCode !== null || this.child.signalCode !== null) {
      throw new WorkflowError("CHILD_EXITED", phase, "llama");
    }
  }

  async waitReady(signal?: AbortSignal): Promise<LoadedModel> {
    const deadline = performance.now() + this.settings.native_startup_timeout_ms;
    let lastError: WorkflowError | null = null;
    try {
      while (performance.now() < deadline) {
        signal?.throwIfAborted();
        this.assertAlive("health");
        try {
          const healthReply = await callLocalJsonApi({
            method: "GET",
            url: `${this.selected.native.base_url}/health`,
            schema: NativeHealthResponseSchema,
            timeoutMs: this.settings.http_connect_timeout_ms,
            maxResponseBytes: this.settings.max_generation_response_bytes,
            service: "llama",
            phase: "health",
            signal,
          });
          if (healthReply.status !== 200 || !("status" in healthReply.data) || healthReply.data.status !== "ok") {
            throw new WorkflowError("HEALTH_FAILED", "health", "llama", healthReply.status);
          }
          const propsReply = await callLocalJsonApi({
            method: "GET",
            url: `${this.selected.native.base_url}/props`,
            schema: NativePropsResponseSchema,
            timeoutMs: this.settings.http_connect_timeout_ms,
            maxResponseBytes: this.settings.native_max_metadata_bytes,
            service: "llama",
            phase: "health",
            signal,
          });
          if (propsReply.status === 200) {
            this.assertAlive("health");
            const pid = this.child!.pid!;
            const expectedRel = `backend/models/${this.selected.identity.filename}`;
            const expectedAbs = join(this.root, "backend", "models", this.selected.identity.filename);
            const skipKernelCheck = this.commandOverride?.skipPortOwnerKernelCheck ?? (process.platform !== "linux");
            const ownsPort = skipKernelCheck
              ? true
              : linuxProcessOwnsPort(pid, this.selected.native.port, this.settings.native_max_metadata_bytes);
            if (
              (propsReply.data.model_path !== expectedRel && propsReply.data.model_path !== expectedAbs)
              || propsReply.data.model_alias !== this.selected.identity.model_id
              || !ownsPort
            ) {
              throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "health", "llama");
            }
            this.loaded = LoadedModelSchema.parse({
              model_id: propsReply.data.model_alias,
              weights_path: expectedRel,
              sha256: this.selected.identity.sha256,
              pid,
            });
            this.startup = "ready";
            this.startupMs = performance.now() - this.startedAtMs;
            this.log.emit("ready", "INFO", { duration_ms: this.startupMs });
            return this.loaded;
          }
        } catch (error) {
          if (error instanceof WorkflowError) {
            const retriable = error.error.code === "HTTP_FAILED"
              || error.error.code === "RESPONSE_INVALID"
              || (error.error.code === "HEALTH_FAILED" && error.error.http_status === 503);
            if (!retriable) throw error;
            lastError = error;
          } else {
            throw error;
          }
        }
        const remaining = Math.max(0, deadline - performance.now());
        if (remaining > 0) {
          await sleep(Math.min(this.settings.poll_interval_ms, remaining));
        }
      }
      throw lastError ?? new WorkflowError("HEALTH_FAILED", "health", "llama");
    } catch (error) {
      const wrapped = error instanceof WorkflowError
        ? error
        : signal?.aborted
        ? new WorkflowError("TASK_CANCELLED", "health", "llama")
        : new WorkflowError("HEALTH_FAILED", "health", "llama");
      this.startup = "failed";
      this.startupMs = performance.now() - this.startedAtMs;
      this.errorCode = wrapped.error.code;
      this.log.emit("failed", "ERROR", { code: wrapped.error.code });
      throw wrapped;
    }
  }

  async close(): Promise<void> {
    if (this.child === null || this.exitedPromise === null) {
      return;
    }
    const earlyExit = this.exitObserved || this.child.exitCode !== null || this.child.signalCode !== null;
    try {
      if (!earlyExit) {
        this.child.kill("SIGTERM");
      }
      const graceful = await this.waitExitWithin(this.settings.native_shutdown_timeout_ms);
      if (!graceful) {
        this.shutdown = "forced";
        this.child.kill("SIGKILL");
        const forced = await this.waitExitWithin(this.settings.native_forced_stop_ms);
        if (!forced) {
          throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "llama");
        }
      }
      const cleanExit = !earlyExit
        && this.shutdown !== "forced"
        && (this.exitCode === 0 || this.exitCode === -15 || this.exitSignal === "SIGTERM");
      if (!cleanExit) {
        throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "llama");
      }
      this.shutdown = "stopped";
      this.log.emit("stopped", "INFO");
    } catch {
      if (this.shutdown !== "forced") {
        this.shutdown = "failed";
      }
      this.cleanupErrorCode = "SERVICE_STOP_FAILED";
      throw new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "llama");
    }
  }

  outcome(): ServerOutcome {
    return ServerOutcomeSchema.parse({
      server_name: "llama-server",
      startup: this.startup,
      startup_ms: this.startupMs,
      shutdown: this.shutdown,
      exit_code: this.exitCode ?? (this.exitSignal === "SIGTERM" ? -15 : this.exitSignal === "SIGKILL" ? -9 : null),
      log_filename: this.log.filename,
      log_available: this.log.available,
      error_code: this.errorCode,
      cleanup_error_code: this.cleanupErrorCode,
    });
  }

  private async waitExitWithin(timeoutMs: number): Promise<boolean> {
    if (this.exitedPromise === null) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.exitedPromise.then(() => true),
        new Promise<false>(resolveTimeout => {
          timer = setTimeout(() => resolveTimeout(false), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
