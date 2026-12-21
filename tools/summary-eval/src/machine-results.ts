/** Which native machine hardware and task-profile fields enter phase evidence? */
import { HostHardwareRowSchema } from "@idhazh/common-contracts";
import { CurrentMachineServerEvidenceSchema } from "@idhazh/host-probes/machine-evidence";
import type { TaskProfile, TaskSample } from "@idhazh/host-probes/profile";
import { z } from "zod";
import { HonoServerOutcomeSchema, MachineUsageSchema } from "./contracts/summary-eval-artifacts.schema";
import type { HonoServerOutcome, MachineUsage } from "./contracts/summary-eval-artifacts.schema";

const serverFields = CurrentMachineServerEvidenceSchema.shape;

export const MachineServerProjectionSchema = z.object({
  version: serverFields.version,
  server_name: serverFields.server_name,
  group: serverFields.group,
  pid: serverFields.pid,
  listener: serverFields.listener,
  identity: serverFields.identity,
  startup: serverFields.startup,
  startup_ms: serverFields.startup_ms,
  shutdown: serverFields.shutdown,
  exit_code: serverFields.exit_code,
  log_filename: serverFields.log_filename,
  log_available: serverFields.log_available,
  error_code: serverFields.error_code,
  cleanup_error_code: serverFields.cleanup_error_code,
});

export const MachineHardwarePacketSchema = z.object({
  cpu_model: HostHardwareRowSchema.shape.cpu_model,
  cpu_logical_processors: HostHardwareRowSchema.shape.cpu_logical_processors,
  cpu_physical_cores: HostHardwareRowSchema.shape.cpu_physical_cores,
  machine_memory_total_mib: HostHardwareRowSchema.shape.machine_memory_total_mib,
  status: z.enum(["collected", "disabled", "failed"]),
  unavailable: z.record(z.string(), z.string()),
  reason: z.enum(["configured_off", "collection_failed"]).nullable(),
});

export function projectMachineProfile(profile: TaskProfile): MachineUsage {
  const first = profile.samples[0];
  const last = profile.samples.at(-1);
  if (first === undefined || last === undefined) {
    throw new Error("Missing actual profile endpoints");
  }
  const projectSample = (sample: TaskSample) => ({
    phase: sample.phase,
    memory_kb: {
      total: sample.memory_kb.total,
      available: sample.memory_kb.available,
    },
    unavailable: sample.unavailable,
  });
  return MachineUsageSchema.parse({
    outcome: profile.outcome,
    end_reason: profile.end_reason,
    started_at: profile.started_at,
    finished_at: profile.finished_at,
    elapsed_ms: profile.elapsed_ms,
    cpu: profile.cpu.reason === null
      ? {
        reason: null,
        value: { user: profile.cpu.value.user, system: profile.cpu.value.system },
      }
      : { reason: profile.cpu.reason },
    machine_available_min_kb: profile.machine_available_min_kb,
    unavailable: profile.unavailable,
    samples: [projectSample(first), projectSample(last)],
  });
}

export function parseMachineServerProjection(value: unknown): HonoServerOutcome {
  return HonoServerOutcomeSchema.parse(MachineServerProjectionSchema.parse(value));
}
