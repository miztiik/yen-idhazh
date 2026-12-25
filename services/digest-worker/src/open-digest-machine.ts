/** Bind one trusted Work launch to its inherited machine listener. */
import { join, resolve } from "node:path";
import { HOST_FINGERPRINT_PRODUCER, readDigestSelection } from "@idhazh/common-contracts";
import type { WriterIdentity } from "@idhazh/common-contracts";
import type { DigestSelectionEvidence } from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { loadConfig } from "@idhazh/host-probes/config";
import { captureProcessPin } from "@idhazh/host-probes/process-identity";
import { captureMachineFingerprint, verifyHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { TaskPerformanceExecutionSchema } from "@idhazh/task-performance/config";
import { z } from "zod";
import { createDigestMachine } from "./record-digest-performance";
import { readWorkProcesses } from "./read-work-processes";
import { digestWorkTraceContext, requireDigestWorkWriter } from "./read-digest-work-selection";
import { retainDigestPerformanceFile } from "./retain-digest-performance";

const PinsSchema = z.strictObject({
  machine_api: z.object({ pid: z.int().positive(), start_ticks: z.string().regex(/^(0|[1-9]\d*)$/) }).nullable(),
  command_supervisor: z.object({ pid: z.int().positive(), start_ticks: z.string().regex(/^(0|[1-9]\d*)$/) }).nullable(),
});
const PositiveIntegerText = z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(z.int().positive().safe());
const StatePath = z.string().regex(/^backend\/var\/machine-task-[^/\\:]+\/state$/);

export async function resolveDigestMachineBinding(input: {
  root: string;
  selection: ReturnType<typeof readDigestSelection>;
  writer: WriterIdentity;
  plan?: DigestSelectionEvidence;
  env: NodeJS.ProcessEnv;
}) {
  const { root, writer, selection, env } = input;
  requireDigestWorkWriter(selection, writer, input.plan);
  const server = await loadHonoSettings(root, "machine");
  const expectedOrigin = apiOrigin(server);
  if (env.IDHAZH_MACHINE_API_ORIGIN !== expectedOrigin) throw new Error("Machine listener differs from committed configuration");
  const stateRoot = resolve(root, ...StatePath.parse(env.IDHAZH_MACHINE_API_STATE_ROOT).split("/"));
  const timeoutMs = PositiveIntegerText.parse(env.IDHAZH_MACHINE_API_TIMEOUT_MS);
  const maxResponseBytes = PositiveIntegerText.parse(env.IDHAZH_MACHINE_API_MAX_RESPONSE_BYTES);
  const pins = PinsSchema.parse(JSON.parse(env.IDHAZH_MACHINE_PROCESS_PINS ?? "null") as unknown);
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  if (timeoutMs !== Math.max(server.supervision.readiness_timeout_ms, probes.task_profile.lifecycle_timeout_ms)
    || maxResponseBytes !== probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1)) {
    throw new Error("Machine request limits differ from the trusted listener settings");
  }
  const execution = TaskPerformanceExecutionSchema.parse({
    run_id: writer.run_id, attempt: writer.attempt, pipeline_name: writer.pipeline_name, shard: writer.shard,
    git_sha: writer.git_sha, runner_job: writer.job, accounting_days: [selection.date],
  });
  const hostExecution = {
    run_id: writer.run_id, attempt: writer.attempt, pipeline_name: writer.pipeline_name,
    task_name: writer.task_name, shard: writer.shard, git_sha: writer.git_sha, job: writer.job,
  };
  const configRoot = join(root, "config");
  return { expectedOrigin, stateRoot, timeoutMs, maxResponseBytes, pins, probes, execution, hostExecution, configRoot };
}

export async function openDigestMachine(input: {
  root: string;
  performanceDirectory: string;
  selection: ReturnType<typeof readDigestSelection>;
  writer: WriterIdentity;
  plan?: DigestSelectionEvidence;
  env: NodeJS.ProcessEnv;
  signal: AbortSignal;
  warn: (stage: string) => void;
  modelPin: Parameters<typeof readWorkProcesses>[0]["modelPin"];
}) {
  const { root, writer, selection } = input;
  const { expectedOrigin, stateRoot, timeoutMs, maxResponseBytes, pins, probes, execution, hostExecution, configRoot } =
    await resolveDigestMachineBinding(input);
  const target = captureProcessPin(process.pid, probes.max_proc_bytes);
  if (target === null) input.warn("worker_process_pin_unavailable");
  if (pins.machine_api === null || pins.command_supervisor === null) input.warn("supervisor_process_pin_unavailable");
  const { inventory, watch } = await readWorkProcesses({
    origin: expectedOrigin, env: input.env, maxProcBytes: probes.max_proc_bytes, warn: input.warn, modelPin: input.modelPin,
    required: [
      { role: "digest-worker", slot: 0, pin: target },
      { role: "machine-api", slot: 0, pin: pins.machine_api },
      { role: "command-supervisor", slot: 0, pin: pins.command_supervisor },
    ],
  });
  const outputRoot = input.performanceDirectory;
  const completedFiles: Array<Awaited<ReturnType<typeof retainDigestPerformanceFile>> & {
    writer: WriterIdentity; date: string; shard: number;
  }> = [];
  let opening: Parameters<typeof createDigestMachine>[0]["opening"];
  try {
    const fingerprint = await captureMachineFingerprint({
      configRoot, origin: expectedOrigin, date: selection.date,
      writer: { ...hostExecution, producer: HOST_FINGERPRINT_PRODUCER },
      pid: process.pid, signal: input.signal,
    });
    if (fingerprint?.status === "written") {
      const receipt = fingerprint.files[0];
      if (receipt === undefined) throw new Error("Host fingerprint omitted its file receipt");
      await verifyHostFingerprintFile({ stateRoot, configRoot, date: selection.date, execution: hostExecution, receipt });
      const retained = await retainDigestPerformanceFile({
        stateRoot, outputRoot, receipt,
        verify: retainedRoot => verifyHostFingerprintFile({
          stateRoot: retainedRoot, configRoot, date: selection.date, execution: hostExecution, receipt,
        }),
      });
      completedFiles.push({ ...retained, writer: { ...hostExecution, producer: HOST_FINGERPRINT_PRODUCER },
        date: selection.date, shard: writer.shard });
      opening = { receipt, execution: hostExecution, configRoot };
    } else input.warn("host_fingerprint_unavailable_or_disabled");
  } catch {
    input.warn("host_fingerprint_failed");
  }
  const machine = await createDigestMachine({
    origin: expectedOrigin, stateRoot, registryPath: join(configRoot, "ledgers.json"),
    timeoutMs, maxResponseBytes, context: digestWorkTraceContext(input.plan), execution, date: selection.date,
    ...(opening === undefined ? {} : { opening }),
  });
  return { machine, target, inventory, watch, stateRoot, outputRoot, completedFiles };
}
