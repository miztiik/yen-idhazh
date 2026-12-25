/** How does a workflow phase start, wait for readiness from, and close its owned machine-task helper? */
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeLogText } from "@idhazh/common-contracts/write-log-line";
import {
  HardwareSchema,
  HonoServerOutcomeSchema,
  MachineUsageSchema,
  WorkflowError,
} from "./contracts/summary-eval-artifacts.schema";
import type {
  Hardware,
  HonoServerOutcome,
  MachineUsage,
  PhaseName,
  PipelineError,
  RunIdentity,
} from "./contracts/summary-eval-artifacts.schema";
import type { WorkflowSettings } from "./contracts/workflow-settings.schema";
import { CONTROL_VERSION, MACHINE_STARTUP_VERSION, readPackets } from "./machine-task";

const HostReadyPacketSchema = z.strictObject({
  version: z.literal(CONTROL_VERSION),
  kind: z.literal("ready"),
  service: z.literal("host"),
  startup_id: z.uuidv4(),
  pid: z.int().positive(),
  profile_started: z.boolean(),
  lifecycle_timeout_ms: z.int().positive(),
  hardware: HardwareSchema,
});

const HostFailedPacketSchema = z.strictObject({
  version: z.literal(CONTROL_VERSION),
  kind: z.literal("failed"),
  service: z.literal("host"),
  startup_id: z.uuidv4(),
  pid: z.int().positive(),
  error_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/),
  http_status: z.int().min(100).max(599).nullable(),
});

const HostStoppedPacketSchema = z.strictObject({
  version: z.literal(CONTROL_VERSION),
  kind: z.literal("stopped"),
  service: z.literal("host"),
  startup_id: z.uuidv4(),
  pid: z.int().positive(),
  clean: z.boolean(),
  worker_exit_confirmed: z.null(),
  error_code: z.string().nullable(),
  cleanup_error_code: z.string().nullable(),
  http_status: z.int().min(100).max(599).nullable(),
  machine: MachineUsageSchema.nullable(),
  server: HonoServerOutcomeSchema.nullable(),
});

const HostControlPacketSchema = z.discriminatedUnion("kind", [
  HostReadyPacketSchema,
  HostFailedPacketSchema,
  HostStoppedPacketSchema,
]);

export interface MachineTaskCommandOverride {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd?: string;
}

export interface ClosedMachineTaskResult {
  readonly hostStopped: boolean;
  readonly machine: MachineUsage | null;
  readonly server: HonoServerOutcome | null;
  readonly errors: readonly PipelineError[];
}

export class SupervisedMachineTask {
  private readonly startupId = randomUUID();
  private child: ChildProcess | null = null;
  private packetIterator: AsyncGenerator<unknown> | null = null;
  private exitedPromise: Promise<{ code: number | null }> | null = null;
  private inputFailed = false;
  private lifecycleTimeoutMs: number | null = null;
  hardware: Hardware | null = null;

  constructor(
    private readonly root: string,
    private readonly run: RunIdentity,
    private readonly phase: PhaseName,
    private readonly settings: WorkflowSettings,
    private readonly operationMetadata: OperationMetadata,
    private readonly requestId: string | null,
    private readonly correlationId: string | null,
    private readonly commandOverride?: MachineTaskCommandOverride,
  ) {}

  start(): void {
    const defaultScript = fileURLToPath(new URL("./machine-task.ts", import.meta.url));
    const executable = this.commandOverride?.executable ?? process.execPath;
    const args = this.commandOverride?.args ?? ["run", "--no-install", defaultScript, this.root];
    const proc = spawn(executable, [...args], {
      cwd: this.commandOverride?.cwd ?? this.root,
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.exitedPromise = new Promise(resolveExit => {
      proc.once("exit", code => resolveExit({ code }));
      proc.once("error", () => resolveExit({ code: null }));
    });
    if (proc.pid === undefined || proc.stdin === null || proc.stdout === null) {
      throw new WorkflowError("STARTUP_FAILED", "startup", "host");
    }
    proc.stdin.on("error", () => { this.inputFailed = true; });
    proc.stderr?.on("data", chunk => writeLogText(chunk));
    this.child = proc;
    this.packetIterator = readPackets(proc.stdout, this.settings.control_max_bytes);
    const startupPacket = {
      version: MACHINE_STARTUP_VERSION,
      operation_metadata: this.operationMetadata,
      startup: {
        version: CONTROL_VERSION,
        startup_id: this.startupId,
        context: {
          run_id: `${this.run.started_at.slice(0, 10)}-${this.run.run_id}`,
          pipeline_name: this.settings.pipeline_name,
          task_name: `${this.settings.task_name}-${this.phase}`,
        },
        git_sha: this.run.git_sha,
        attempt: this.run.attempt,
        request_id: this.requestId,
        correlation_id: this.correlationId,
        phase: this.phase,
        run: this.run,
      },
    };
    const encoded = `${JSON.stringify(startupPacket)}\n`;
    if (Buffer.byteLength(encoded, "utf8") > this.settings.control_max_bytes) {
      throw new WorkflowError("CHILD_PROTOCOL_FAILED", "startup", "host");
    }
    proc.stdin.write(encoded);
  }

  async waitReady(): Promise<{ hardware: Hardware; profileStarted: boolean }> {
    const packet = await this.readNextPacket(this.settings.host_startup_timeout_ms, "startup");
    if (packet.startup_id !== this.startupId || packet.pid !== this.child?.pid) {
      throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "startup", "host");
    }
    if (packet.kind === "failed") {
      throw new WorkflowError(
        "STARTUP_FAILED",
        "startup",
        "host",
        packet.http_status,
        packet.error_code,
      );
    }
    if (packet.kind !== "ready") {
      throw new WorkflowError("STARTUP_IDENTITY_MISMATCH", "startup", "host");
    }
    this.lifecycleTimeoutMs = packet.lifecycle_timeout_ms;
    this.hardware = packet.hardware;
    return {
      hardware: packet.hardware,
      profileStarted: packet.profile_started,
    };
  }

  async close(workComplete: boolean): Promise<ClosedMachineTaskResult> {
    if (this.child === null || this.exitedPromise === null) {
      return { hostStopped: false, machine: null, server: null, errors: [] };
    }
    const errors: PipelineError[] = [];
    let machine: MachineUsage | null = null;
    let server: HonoServerOutcome | null = null;

    const closeTimeoutMs = this.lifecycleTimeoutMs !== null
      ? this.lifecycleTimeoutMs + this.settings.host_stop_grace_ms
      : this.settings.host_shutdown_timeout_ms;

    if (this.child.stdin && !this.child.stdin.destroyed && !this.inputFailed) {
      this.child.stdin.end(`${JSON.stringify({ kind: "stop", outcome: workComplete ? "success" : "error" })}\n`);
    }

    let stoppedCleanly = false;
    try {
      const packet = await this.readNextPacket(closeTimeoutMs, "cleanup");
      if (packet.kind === "stopped" && packet.startup_id === this.startupId && packet.pid === this.child.pid) {
        machine = packet.machine;
        server = packet.server;
        stoppedCleanly = packet.clean;
        if (!packet.clean) {
          const source = packet.cleanup_error_code ?? packet.error_code ?? null;
          errors.push(new WorkflowError("HOST_FAILED", "host", "host", packet.http_status, source).error);
        }
      } else {
        errors.push(new WorkflowError("CHILD_PROTOCOL_FAILED", "cleanup", "host").error);
      }
    } catch (error) {
      errors.push(
        error instanceof WorkflowError
          ? error.error
          : new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "host").error,
      );
    }

    let exit = await this.waitExit(this.settings.host_stop_grace_ms);
    if (exit === null) {
      this.child.kill("SIGTERM");
      exit = await this.waitExit(this.settings.host_stop_grace_ms);
      if (exit === null) {
        this.child.kill("SIGKILL");
        await this.waitExit(this.settings.host_forced_stop_ms);
      }
      stoppedCleanly = false;
      errors.push(new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "host").error);
    } else if (exit.code !== 0 && stoppedCleanly) {
      stoppedCleanly = false;
      errors.push(new WorkflowError("SERVICE_STOP_FAILED", "cleanup", "host").error);
    }

    return {
      hostStopped: stoppedCleanly && exit?.code === 0,
      machine,
      server,
      errors,
    };
  }

  private async readNextPacket(
    timeoutMs: number,
    phase: "startup" | "cleanup",
  ): Promise<z.infer<typeof HostControlPacketSchema>> {
    if (this.packetIterator === null) {
      throw new WorkflowError("CHILD_PROTOCOL_FAILED", phase, "host");
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let nextValue: IteratorResult<unknown>;
    try {
      nextValue = await Promise.race([
        this.packetIterator.next(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new WorkflowError(phase === "startup" ? "STARTUP_FAILED" : "SERVICE_STOP_FAILED", phase, "host")),
            timeoutMs,
          );
        }),
      ]);
    } catch (error) {
      if (error instanceof WorkflowError) throw error;
      throw new WorkflowError("CHILD_PROTOCOL_FAILED", phase, "host");
    } finally {
      clearTimeout(timer);
    }
    if (nextValue.done) {
      throw new WorkflowError("CHILD_EXITED", phase, "host");
    }
    const parsed = HostControlPacketSchema.safeParse(nextValue.value);
    if (!parsed.success) {
      throw new WorkflowError("CHILD_PROTOCOL_FAILED", phase, "host");
    }
    return parsed.data;
  }

  private async waitExit(timeoutMs: number): Promise<{ code: number | null } | null> {
    if (this.exitedPromise === null) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        this.exitedPromise,
        new Promise<null>(resolveTimeout => {
          timer = setTimeout(() => resolveTimeout(null), timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}
