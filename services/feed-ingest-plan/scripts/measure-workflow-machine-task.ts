/** Keep the existing machine listener alive through the planner's terminal measurement. */
import { randomUUID } from "node:crypto";
import { join, relative } from "node:path";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";
import { loadConfig } from "@idhazh/host-probes/config";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadTaskPerformanceSettings, resolveTaskMemory } from "@idhazh/task-performance/config";
import { captureWorkflowHostFingerprint, retainWorkflowHostFailure } from "./feed-ingest-plan-host-fingerprint";
import { measurePlannerTask } from "./record-planner-task";
import { plannerTaskWriter } from "./workflow-plan-task";
import type { MeasurePlannerRequest } from "./feed-ingest-plan-http-client";

export async function measureWorkflowMachineTask(input: Omit<
  Parameters<typeof captureWorkflowHostFingerprint>[0], "origin"
> & { run: ServerRun; registryPath: string; memory: string | undefined }, plan: (measure?: MeasurePlannerRequest) => Promise<void>) {
  let planned: Promise<void> | undefined;
  const startPlan = (measure?: MeasurePlannerRequest) => planned ??= Promise.resolve().then(() => plan(measure));
  try {
    const [server, config, settings] = await Promise.all([
      loadHonoSettings(input.root, "machine"),
      loadConfig(join(input.root, "config", "host-probes.json")),
      loadTaskPerformanceSettings(join(input.root, "config", "idhazh.json")),
    ]);
    const { task_name: _task, ...writer } = plannerTaskWriter(input.identity);
    await superviseMachineApiTask({
      root: input.root,
      startup: {
        group: "machine", nonce: randomUUID(), server,
        directory: relative(input.root, input.directory).replaceAll("\\", "/"),
        state_root: relative(input.root, input.stateRoot).replaceAll("\\", "/"),
        registry_path: input.registryPath, run: input.run,
        task_performance: { ...writer, runner_job: input.identity.job, accounting_days: [writer.run_id.slice(0, 10)] },
        task_profile_memory_enabled: resolveTaskMemory(input.memory, settings),
      },
      request: async (origin, signal) => {
        const host = await captureWorkflowHostFingerprint({ ...input, origin, signal });
        signal.throwIfAborted();
        const measure = measurePlannerTask({
          origin, directory: input.directory, identity: input.identity, config, context: input.run.context,
          hostUnitId: host.host.status === "recorded" ? host.host.files[0]?.unit_id ?? null : null,
          ...(input.signal === undefined ? {} : { workflowSignal: input.signal }),
        });
        let measurement: ReturnType<MeasurePlannerRequest> | undefined;
        try { await startPlan((...args) => measurement = measure(...args)); }
        finally {
          // On child exit the supervisor can return before the final measurement request settles.
          await measurement?.then(() => {}, () => {});
        }
      },
    });
  } catch (error) {
    const failures: unknown[] = [error];
    if (planned === undefined) {
      try { await retainWorkflowHostFailure(input, error); }
      catch (retention) { failures.push(retention); }
      if (!input.signal?.aborted) startPlan();
    }
    try { await planned; }
    catch (planningFailure) { if (planningFailure !== error) failures.push(planningFailure); }
    throw failures.length === 1 ? error : new AggregateError(failures, "Machine and planner tasks did not complete");
  }
}
