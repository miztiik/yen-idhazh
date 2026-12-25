/** How does one phase call the shared machine APIs and close their owned server? */
import { randomUUID } from "node:crypto";
import { unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Readable } from "node:stream";
import { createRootContext, OperationMetadataSchema, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { FINGERPRINT_PATH } from "@idhazh/host-fingerprints/api";
import { FingerprintResponseSchema } from "@idhazh/host-fingerprints/response";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { CurrentMachineServerEvidenceSchema } from "@idhazh/host-probes/machine-evidence";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import { readProcessIdentity } from "@idhazh/host-probes/process-identity";
import type { TaskProfile } from "@idhazh/host-probes/profile";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "@idhazh/host-probes/profile-commands";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import {
  MachineHardwarePacketSchema,
  parseMachineServerProjection,
  projectMachineProfile,
} from "./machine-results";

export const CONTROL_VERSION = "2026-11-05" as const;
export const MACHINE_STARTUP_VERSION = "2026-11-08" as const;

export const LegacyMachineStartupSchema = z.strictObject({
  version: z.literal(CONTROL_VERSION),
  startup_id: z.uuidv4(),
  context: z.strictObject({
    run_id: z.string(),
    pipeline_name: z.string(),
    task_name: z.string(),
  }),
  git_sha: z.string().regex(/^[0-9a-f]{40}$/),
  attempt: z.int().positive(),
  request_id: z.uuidv4().nullable(),
  correlation_id: z.uuidv4().nullable(),
  phase: z.enum(["generation", "evaluation"]),
  run: z.strictObject({
    run_id: z.string(),
    attempt: z.int().positive(),
    git_sha: z.string(),
    started_at: z.iso.datetime(),
  }),
});

export const MachineStartupSchema = z.strictObject({
  version: z.literal(MACHINE_STARTUP_VERSION),
  startup: LegacyMachineStartupSchema,
  operation_metadata: OperationMetadataSchema,
}).meta({
  version: MACHINE_STARTUP_VERSION,
  readCompatibility: "read legacy flat 2026-11-05 startup without adding metadata",
  changelog: [
    { version: MACHINE_STARTUP_VERSION, change: "Carry the issued machine launch operation in a transient wrapper." },
  ],
});

const MachineStartupInputSchema = z.discriminatedUnion("version", [
  MachineStartupSchema,
  LegacyMachineStartupSchema,
]);

export function readMachineStartup(value: unknown) {
  return MachineStartupInputSchema.parse(value);
}

const StopCommandSchema = z.strictObject({
  kind: z.literal("stop"),
  outcome: z.enum(["success", "error"]),
});

const CauseCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/)
  .refine(value => value === value.trim());

function projectFailureCode(error: unknown, fallback: string): string {
  if (error instanceof Error && "code" in error) {
    const code = CauseCodeSchema.safeParse(error.code);
    if (code.success) return code.data;
  }
  return fallback;
}

function reportFailure(code: string, stage: string, httpStatus: number | null): void {
  writeEventLine({
    event: "summary_machine_failed",
    code,
    stage,
    http_status: httpStatus,
  });
}

export async function* readPackets(stream: Readable, limit: number): AsyncGenerator<unknown> {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, Buffer.from(chunk)]);
    let end: number;
    while ((end = pending.indexOf("\n")) !== -1) {
      if (end + 1 > limit) throw new Error("Private packet exceeded its byte allowance");
      const line = pending.subarray(0, end);
      pending = pending.subarray(end + 1);
      yield JSON.parse(line.toString("utf8"));
    }
    if (pending.length > limit) throw new Error("Private packet exceeded its byte allowance");
  }
  if (pending.length !== 0) throw new Error("Private packet ended before its newline");
}

function emit(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

async function main(): Promise<void> {
  const root = resolve(Bun.argv[2]!);
  const pipeline = z.object({
    output_directory: z.string(),
    control_max_bytes: z.int().positive(),
    max_response_bytes: z.int().positive(),
    http_connect_timeout_ms: z.int().positive(),
  }).parse(await Bun.file(join(root, "config", "summary-evals", "workflow.json")).json());
  const runtime = join(root, pipeline.output_directory);
  const packets = readPackets(process.stdin, pipeline.control_max_bytes);
  const input = readMachineStartup((await packets.next()).value);
  const startup = "startup" in input ? input.startup : input;
  const context = "operation_metadata" in input ? input.operation_metadata : createRootContext();
  const cancellation = new AbortController();
  const abort = () => cancellation.abort(new Error("Machine task parent stopped"));
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  const closing = packets.next().then(value => {
    if (value.done) {
      abort();
      return null;
    }
    return StopCommandSchema.parse(value.value);
  }).catch(() => {
    abort();
    return null;
  });

  let profile: TaskProfile | null = null;
  let clean = true;
  let server: z.infer<typeof CurrentMachineServerEvidenceSchema> | null = null;
  let currentEvidence = false;
  let announced = false;
  let stage = "MACHINE_SETTINGS_INVALID";
  let httpStatus: number | null = null;
  let errorCode: string | null = null;
  let cleanupErrorCode: string | null = null;

  try {
    const probes = await loadConfig(join(runtime, "config", "host-probes.json"));
    stage = "MACHINE_EVIDENCE_INVALID";
    await unlink(join(runtime, "logs", "hono-server-machine.json")).catch(error => {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    });
    currentEvidence = true;
    stage = "MACHINE_API_STARTUP_INVALID";
    const listener = await loadHonoSettings(runtime, "machine");
    await superviseMachineApiTask({
      root: runtime,
      signal: cancellation.signal,
      startup: {
        group: "machine",
        nonce: randomUUID(),
        state_root: "host",
        directory: "logs",
        server: listener,
        run: {
          run_id: startup.run.run_id,
          attempt: startup.run.attempt,
          started_at: startup.run.started_at,
          context,
        },
      },
      request: async (origin, signal) => {
        async function call<T>(path: string, body: unknown, schema: z.ZodType<T>): Promise<T> {
          const response = await fetch(origin + path, {
            method: "POST",
            redirect: "error",
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(Math.max(pipeline.http_connect_timeout_ms, probes.task_profile.lifecycle_timeout_ms)),
            ]),
            headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
            body: JSON.stringify(body),
          });
          httpStatus = response.status;
          if (response.status !== 200 || response.body === null) throw new Error("Machine API failed");
          const reader = response.body.getReader();
          let size = 0;
          const chunks: Uint8Array[] = [];
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              size += value.byteLength;
              if (size > pipeline.max_response_bytes) {
                await reader.cancel();
                throw new Error("Machine response exceeded its byte allowance");
              }
              chunks.push(value);
            }
          } finally {
            reader.releaseLock();
          }
          return schema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        }

        stage = "MACHINE_PROCESS_IDENTITY_INVALID";
        httpStatus = null;
        const target = readProcessIdentity(process.pid, probes.max_proc_bytes, {});
        if (target.reason !== null) throw new Error("Owned machine-task identity is unavailable");
        const pin = { pid: target.value.pid, start_ticks: target.value.start_ticks };

        stage = "MACHINE_FINGERPRINT_FAILED";
        const hardware = await call(
          FINGERPRINT_PATH,
          {
            date: startup.run.started_at.slice(0, 10),
            writer: {
              ...startup.context,
              git_sha: startup.git_sha,
              attempt: startup.attempt,
              job: process.env.GITHUB_JOB ?? null,
              shard: 0,
              producer: "telemetry.silicon",
            },
            target: pin,
          },
          FingerprintResponseSchema,
        );

        stage = "MACHINE_PROFILE_START_FAILED";
        const started = await call(
          START_TASK_PROFILE_PATH,
          { identity: startup.context, target: pin },
          StartTaskProfileResponseSchema,
        );
        if (started.status !== "started") throw new Error("Required task profile is disabled");

        emit({
          version: CONTROL_VERSION,
          kind: "ready",
          service: "host",
          startup_id: startup.startup_id,
          pid: process.pid,
          profile_started: true,
          lifecycle_timeout_ms: probes.task_profile.lifecycle_timeout_ms + listener.supervision.shutdown_timeout_ms,
          hardware: MachineHardwarePacketSchema.parse({
            cpu_model: null,
            cpu_logical_processors: null,
            cpu_physical_cores: null,
            machine_memory_total_mib: null,
            ...(hardware.status === "written" ? hardware.row : {}),
            status: hardware.status === "written" ? "collected" : "disabled",
            unavailable: hardware.unavailable,
            reason: hardware.status === "written" ? null : "configured_off",
          }),
        });
        announced = true;

        stage = "MACHINE_CONTROL_CLOSED";
        httpStatus = null;
        const command = await closing;
        if (command === null) throw new Error("Explicit profile close was not received");

        stage = "MACHINE_PROFILE_STOP_FAILED";
        const result = await call(
          STOP_TASK_PROFILE_PATH,
          { handle: started.handle, outcome: command.outcome },
          StopTaskProfileResponseSchema,
        );
        if (
          result.status !== "stopped"
          || result.handle !== started.handle
          || JSON.stringify(OperationMetadataSchema.strip().parse(started))
            !== JSON.stringify(OperationMetadataSchema.strip().parse(result.profile))
        ) {
          throw new Error("Closed profile does not match the admitted operation");
        }
        profile = result.profile;
        stage = "MACHINE_API_CLEANUP_FAILED";
        httpStatus = null;
      },
    });
  } catch (error) {
    clean = false;
    const code = projectFailureCode(error, stage);
    if (announced && stage === "MACHINE_API_CLEANUP_FAILED") cleanupErrorCode = code;
    else errorCode = code;
    reportFailure(code, stage, httpStatus);
    if (!announced) {
      emit({
        version: CONTROL_VERSION,
        kind: "failed",
        service: "host",
        startup_id: startup.startup_id,
        pid: process.pid,
        error_code: code,
        http_status: httpStatus,
      });
    }
  } finally {
    let machine = null;
    let serverProjection = null;
    try {
      if (!currentEvidence) throw new Error("No current machine server evidence was started");
      const file = Bun.file(join(runtime, "logs", "hono-server-machine.json"));
      if (file.size > pipeline.max_response_bytes) throw new Error("Oversized server evidence");
      server = CurrentMachineServerEvidenceSchema.parse(await file.json());
      if (
        server.group !== "machine"
        || server.run_id !== startup.run.run_id
        || server.attempt !== startup.run.attempt
        || server.started_at !== startup.run.started_at
      ) {
        throw new Error("Stale machine evidence");
      }
      profile ??= server.reported_profiles.at(-1) ?? null;
      cleanupErrorCode ??= server.cleanup_error_code;
      serverProjection = parseMachineServerProjection(server);
      if (profile !== null) machine = projectMachineProfile(profile);
    } catch {
      clean = false;
      server = null;
      if (errorCode === null || announced) cleanupErrorCode ??= "MACHINE_EVIDENCE_INVALID";
    }
    if (cleanupErrorCode !== null) {
      clean = false;
      reportFailure(cleanupErrorCode, "MACHINE_CLEANUP_FAILED", null);
    }
    emit({
      version: CONTROL_VERSION,
      kind: "stopped",
      service: "host",
      startup_id: startup.startup_id,
      pid: process.pid,
      clean,
      worker_exit_confirmed: null,
      error_code: errorCode,
      cleanup_error_code: cleanupErrorCode,
      http_status: httpStatus,
      machine,
      server: serverProjection,
    });
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
    process.stdin.destroy();
    if (!clean) process.exitCode = 1;
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    reportFailure(projectFailureCode(error, "MACHINE_SETUP_FAILED"), "MACHINE_SETUP_FAILED", null);
    process.exitCode = 1;
  }
}
