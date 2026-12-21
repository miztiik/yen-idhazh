/** Do interrupted native measurements survive graceful manager shutdown and process exit? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { START_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { TaskProfileSchema } from "@idhazh/host-probes/profile";
import { StartTaskProfileResponseSchema } from "../../host-probes/src/api/task-command-schema";
import { parseProcessStat } from "../../host-probes/src/task-profile/process-stat";
import { recordedPlannerProcess } from "./planner-process-recordings";
import { renderServerEvidence } from "../scripts/feed-ingest-plan-server-report";
import { prepareServerArtifacts } from "../scripts/feed-ingest-plan-server-artifacts";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { readMachineServerEvidence, MachineServerEvidenceSchema } from "@idhazh/host-probes/machine-evidence";
import { superviseMachineApiTask } from "@idhazh/host-probes/machine-supervisor";

test("shutdown-only native profile data survives manager cleanup and the owned process exit", async () => {
  const fixture = await recordedPlannerProcess();
  const run = { run_id: "700", attempt: 3, started_at: fixture.startup.runtime.captured_at, context: createRootContext() };
  try {
    const result = await superviseMachineApiTask({
      root: fixture.directory,
      serverEntry: fileURLToPath(new URL("../../host-probes/test/run-recorded-machine-api-child.ts", import.meta.url)),
      startup: {
        group: "machine", nonce: randomUUID(), server: await loadHonoSettings(fixture.directory, "machine"),
        directory: relative(fixture.directory, fixture.evidence).replaceAll("\\", "/"),
        state_root: relative(fixture.directory, fixture.inputs.outputRoot).replaceAll("\\", "/"),
        run,
      },
      request: async (origin, signal) => {
        const health = await fetch(new URL(API_HEALTH_PATH, origin), { signal });
        const ready = ApiReadySchema.parse((await health.json()).identity);
        const input = await Bun.file(new URL("../../../tests/fixtures/host-probes/process-inputs.json", import.meta.url)).json();
        const pin = parseProcessStat(ready.pid, input.stat.replace("4242 ", `${ready.pid} `));
        if (pin.reason !== null) throw new Error("The named process recording must contain its PID pin");
        const response = await fetch(new URL(START_TASK_PROFILE_PATH, origin), {
          method: "POST", signal,
          headers: { "content-type": "application/json", ...writeTraceContext(run.context) },
          body: JSON.stringify({
            identity: { pipeline_name: "recorded-work", task_name: "shutdown-profile-retention", run_id: "recorded-run" },
            target: { pid: ready.pid, start_ticks: pin.value.start_ticks },
          }),
        });
        expect(response.status).toBe(200);
        const started = StartTaskProfileResponseSchema.parse(await response.json());
        if (started.status !== "started") throw new Error("The real collector must be active before server shutdown");
        return { started, pid: ready.pid };
      },
    });
    expect(() => process.kill(result.pid, 0)).toThrow();
    const [evidence] = await readMachineServerEvidence(fixture.evidence, { run_id: "700", attempt: 3 });
    expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0 });
    if (evidence === undefined) throw new Error("Graceful server exit must retain its evidence");
    expect(evidence.reported_profiles).toHaveLength(1);
    const profile = TaskProfileSchema.parse(evidence.reported_profiles[0]);
    expect(profile).toMatchObject({
      outcome: "cancelled", end_reason: "service_stopped",
      traceId: result.started.traceId, spanId: result.started.spanId, parentSpanId: run.context.spanId,
      identity: { pipeline_name: "recorded-work", task_name: "shutdown-profile-retention", run_id: "recorded-run" },
    });
    expect(profile.sample_count).toBeGreaterThanOrEqual(2);
    expect(profile.samples.at(-1)?.phase).toBe("closing");
    const { reported_profiles: capturedProfiles, ...earlierEvidence } = evidence;
    expect(capturedProfiles).toHaveLength(1);
    expect(MachineServerEvidenceSchema.safeParse(earlierEvidence).success).toBe(false);
    if (earlierEvidence.version !== "2026-11-07") throw new Error("The current writer must retain its declared profile reports");
    const { identity, listener, ...legacy } = earlierEvidence;
    expect(identity?.pid).toBe(result.pid);
    expect(listener.port).toBeGreaterThan(0);
    expect(MachineServerEvidenceSchema.parse({
      ...legacy, version: "2026-11-04",
      log_filename: legacy.log_filename.replace("hono-server_machine_", "hono-server_"),
    }).reported_profiles).toEqual([]);
    await prepareServerArtifacts({ directory: fixture.evidence, runNumber: "700", attempt: 3 });
    const retained = MachineServerEvidenceSchema.parse(await Bun.file(
      join(fixture.evidence, "artifacts", "hono-server-machine.json"),
    ).json());
    expect(retained.reported_profiles).toEqual([profile]);
    const report = renderServerEvidence([evidence]);
    expect(report).toContain("## Table L - API servers");
    expect(report).toContain("## Table M - Captured task measurements");
    expect(report).toContain(`| ${evidence.startup_ms!.toFixed(0)} ms |`);
    expect(report).toContain("Interrupted");
    expect(report).toContain(profile.traceId);
    expect(report).toContain(profile.spanId);
    const logs = await Bun.file(join(fixture.evidence, evidence.log_filename)).text();
    expect(logs).not.toContain("shutdown-profile-retention");
    expect(logs).not.toContain('"samples"');
  } finally { await fixture.close(); }
});
