/** Profile and file one admitted digest ready-work interval. */
import { isDeepStrictEqual } from "node:util";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH, REGISTER_TASK_PROCESS_PATH } from "@idhazh/host-probes/api";
import {
  StartTaskProfileResponseSchema, StopTaskProfileResponseSchema, RegisterTaskProcessResponseSchema,
  StartTaskProfileSchema, RegisterTaskProcessSchema, OwnedProcessInventorySchema,
} from "@idhazh/host-probes/profile-commands";
import { summarizeClosedTaskProfile } from "@idhazh/host-probes";
import { TaskPerformanceMeasurementSchema, taskProcessSlotKey } from "@idhazh/common-contracts";
import { startTaskTimer } from "@idhazh/task-performance/timer";
import { z } from "zod";
import { createDigestMachine } from "./record-digest-performance";
import type { ObserveWorkTextProcesses } from "./read-work-processes";
import { measureDigestModelCalls } from "./measure-digest-model-calls";

type Machine = Awaited<ReturnType<typeof createDigestMachine>>;
type LateProcess = Parameters<typeof RegisterTaskProcessSchema.shape.process.parse>[0];
type Outcome = "success" | "error" | "cancelled";

export function finalizedDigestCount(result: { completed: number; abandoned: number }): number {
  const completed = z.int().nonnegative().parse(result.completed);
  const abandoned = z.int().nonnegative().parse(result.abandoned);
  if (abandoned > completed) throw new Error("Abandoned items cannot exceed finalized shard items");
  return completed - abandoned;
}

export async function beginDigestWork(input: {
  machine: Machine;
  signal: AbortSignal;
  target: { pid: number; start_ticks: string } | null;
  inventory: NonNullable<ReturnType<typeof StartTaskProfileSchema.parse>["inventory"]>;
  watch?: ObserveWorkTextProcesses;
}) {
  input.signal.throwIfAborted();
  const inventory = OwnedProcessInventorySchema.parse(input.inventory);
  if (!inventory.processes.some(process =>
    process.role === "digest-worker" && isDeepStrictEqual(process.pin, input.target))) {
    throw new Error("Digest inventory must contain the pinned worker");
  }
  for (const role of ["machine-api", "command-supervisor"]) {
    if (!inventory.processes.some(process => process.role === role && process.slot === 0)) {
      throw new Error(`Digest inventory must account for ${role}`);
    }
  }
  let opened: Extract<ReturnType<typeof StartTaskProfileResponseSchema.parse>, { status: "started" }> | undefined;
  let accepted = false;
  const issues: unknown[] = [];
  let profileStatus: "started" | "disabled" | "unavailable" = "unavailable";
  const command = input.target === null ? undefined : StartTaskProfileSchema.parse({
    identity: input.machine.identity, target: input.target, inventory, measure_task_cgroup: true,
  });
  try {
    if (command === undefined) throw new Error("Digest worker process pin is unavailable");
    const result = StartTaskProfileResponseSchema.parse(
      await input.machine.post(START_TASK_PROFILE_PATH, command, input.signal),
    );
    if (result.status === "disabled") profileStatus = "disabled";
    else {
      opened = result;
      if (!isDeepStrictEqual(result.target, command.target) || result.traceId !== input.machine.context.traceId
        || result.parentSpanId !== input.machine.context.spanId) {
        throw new Error("Machine profile targets another worker or trace");
      }
      accepted = true;
      profileStatus = "started";
    }
  } catch (error) {
    issues.push(error);
  }
  if (input.signal.aborted) {
    if (opened !== undefined) {
      try {
        await input.machine.post(STOP_TASK_PROFILE_PATH, { handle: opened.handle, outcome: "cancelled" });
      } catch (error) {
        throw new AggregateError([input.signal.reason, error], "Digest admission cancelled and profile cleanup failed");
      }
    }
    input.signal.throwIfAborted();
  }
  const finish = startTaskTimer();
  const model = measureDigestModelCalls();
  let closed = false;
  let pendingRegistrations = 0;
  let registrationFailed = false;
  if (accepted && opened !== undefined) {
    try { await input.watch?.open(opened.handle); }
    catch (error) { issues.push(error); registrationFailed = true; }
  }
  const registered: { role: string; slot: number }[] = [];
  return {
    profileStatus,
    observeModelCall: model.observe,
    async registerProcess(process: LateProcess) {
      if (closed) throw new Error("Digest work profile is already closed");
      if (opened === undefined || !accepted) throw new Error("Digest work profile is unavailable");
      const command = RegisterTaskProcessSchema.parse({ handle: opened.handle, process });
      pendingRegistrations += 1;
      try {
        const reply = RegisterTaskProcessResponseSchema.parse(await input.machine.post(REGISTER_TASK_PROCESS_PATH, command));
        if (reply.status !== "registered") throw new Error(`Digest process registration ${reply.status}`);
        registered.push(command.process);
        return reply;
      } catch (error) {
        registrationFailed = true;
        issues.push(error);
        throw error;
      } finally {
        pendingRegistrations -= 1;
      }
    },
    async close(outcome: Outcome, completedCount: number | null) {
      if (closed) throw new Error("Digest work profile is already closed");
      if (pendingRegistrations !== 0) throw new Error("Digest process registrations have not finished");
      z.enum(["success", "error", "cancelled"]).parse(outcome);
      z.int().nonnegative().nullable().parse(completedCount);
      closed = true;
      const timing = finish();
      const observedOutcome = input.signal.aborted ? "cancelled" : outcome;
      let measured: object = timing;
      let expectedText: Set<string> | undefined;
      if (accepted) {
        try { expectedText = await input.watch?.close(); }
        catch (error) { issues.push(error); registrationFailed = true; }
      }
      let profileEvidence: {
        opened: NonNullable<typeof opened>;
        closed: Extract<ReturnType<typeof StopTaskProfileResponseSchema.parse>, { status: "stopped" }>;
      } | undefined;
      if (opened !== undefined) {
        try {
          const result = StopTaskProfileResponseSchema.parse(
            await input.machine.post(STOP_TASK_PROFILE_PATH, { handle: opened.handle, outcome: observedOutcome }),
          );
          if (!accepted || result.status !== "stopped" || result.handle !== opened.handle || result.end_reason !== "explicit_stop"
            || result.profile.end_reason !== "explicit_stop" || result.profile.outcome !== observedOutcome
            || !isDeepStrictEqual(result.profile.identity, input.machine.identity)
            || result.profile.traceId !== opened.traceId || result.profile.spanId !== opened.spanId
            || result.profile.process_measurements === null
            || [...inventory.processes, ...registered].some(entry => !result.profile.process_measurements?.some(
              row => row.role === entry.role && row.slot === entry.slot))
            || result.profile.processes.worker.closing.pid !== input.target?.pid
            || result.profile.processes.worker.closing.start_ticks !== input.target?.start_ticks) {
            throw new Error("Closed digest profile does not match the owned execution");
          }
          const missingText = [...(expectedText ?? [])].some(key => !result.profile.process_measurements?.some(
            process => taskProcessSlotKey(process) === key));
          measured = {
            ...summarizeClosedTaskProfile(result.profile),
            ...(registrationFailed || missingText ? { process_inventory_coverage: "partial" as const } : {}),
          };
          profileEvidence = { opened, closed: result };
        } catch (error) {
          issues.push(error);
        }
      }
      const measurement = TaskPerformanceMeasurementSchema.parse({
        task_kind: "workflow-task", ...measured, outcome: observedOutcome,
        work_window: "ready-work", completed_count: completedCount, ...model.totals(),
      });
      const receipt = await input.machine.record("work", measurement);
      return { receipt, issues, profileStatus, profileEvidence };
    },
  };
}
