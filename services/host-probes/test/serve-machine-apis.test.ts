/** Do real machine operations and profile shutdown work without a feed application? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext, CurrentTaskPerformanceRowContract, PLANNER_API_PATHS, PLANNER_API_PREFIX, writeTraceContext } from "@idhazh/common-contracts";
import { FINGERPRINT_PATH } from "@idhazh/host-fingerprints/api";
import { FingerprintResponseSchema } from "@idhazh/host-fingerprints/response";
import { readPrivateRawDay } from "@idhazh/ledger-file-writer";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { API_HEALTH_PATH, ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { loadHonoSettings, apiOrigin } from "@idhazh/serve-pipeline-apis/settings";
import { fixture as fingerprintFixture } from "../../host-fingerprints/test/fixture";
import { createMachineApp } from "../src/api/create-machine-app";
import { withMachineSession } from "../src/api/open-machine-session";
import { readVerifiedHostFingerprintFile, runMachineTelemetry } from "../src/api/run-machine-telemetry";
import type { RecordedOpening } from "../src/api/run-machine-telemetry";
import { runRecordingTask } from "../src/api/run-recording-task";
import { superviseMachineApiTask } from "../src/api/supervise-machine-api-task";
import { MachineServerEvidenceSchema, readMachineServerEvidence } from "../src/api/create-machine-server-evidence";
import { loadTaskPerformanceRegistration, RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema } from "@idhazh/task-performance/api";
import { START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH } from "../src/api/server";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "../src/api/task-command-schema";
import { loadConfig } from "../src/config";
import { parseProcessStat, readProcessIdentity } from "../src/task-profile/process-stat";
import { TaskProfileSchema } from "../src/task-profile/profile-schema";
import type { TaskProfile } from "../src/task-profile/profile-schema";
import { recordedMachineTask } from "./machine-api-recordings";
import { MachineApiStartupSchema } from "../src/api/read-machine-api-startup";
import { summarizeClosedTaskProfile } from "../src/task-profile/summarize-closed-profile";

const json = (body: unknown, carrier = {}) => ({
  method: "POST", headers: { "content-type": "application/json", ...carrier }, body: JSON.stringify(body),
});

test("machine startup requires shared supervision without a legacy feed or top-level fallback", async () => {
  const server = await loadHonoSettings(fileURLToPath(new URL("../../../", import.meta.url)), "machine");
  const startup = MachineApiStartupSchema.parse({
    group: "machine", nonce: randomUUID(), state_root: "state", directory: "logs", server,
    run: { run_id: "700", attempt: 3, started_at: "2026-11-04T00:00:00Z", context: createRootContext() },
  });
  const { supervision, ...listener } = server;
  const missing = MachineApiStartupSchema.safeParse({ ...startup, server: listener });
  expect(missing.success).toBe(false);
  if (missing.success) throw new Error("Missing shared supervision must fail before child startup");
  expect(missing.error.issues.map(issue => issue.path)).toContainEqual(["server", "supervision"]);
  expect(MachineApiStartupSchema.safeParse({ ...startup, supervision }).success).toBe(false);
  expect(MachineApiStartupSchema.safeParse({ ...startup, task_profile_memory_enabled: false }).success).toBe(false);
});

test("machine-only shutdown waits for its real profile worker and asynchronous report", async () => {
  const host = await fingerprintFixture();
  const settings = await loadHonoSettings(fileURLToPath(new URL("../../../", import.meta.url)), "machine");
  const reservation = Bun.serve({ hostname: settings.hostname, port: 0, fetch: () => new Response() });
  settings.port = reservation.port!;
  await reservation.stop(true);
  const config = await loadConfig(new URL("../../../config/host-probes.json", import.meta.url));
  config.task_profile.enabled = true;
  const procRoot = join(host.directory, "proc");
  await mkdir(join(procRoot, String(process.pid)), { recursive: true });
  const processInput = await Bun.file(new URL("../../../tests/fixtures/host-probes/process-inputs.json", import.meta.url)).json();
  const stat = processInput.stat.replace("4242 ", `${process.pid} `);
  await writeFile(join(procRoot, String(process.pid), "stat"), stat);
  const pin = parseProcessStat(process.pid, stat);
  if (pin.reason !== null) throw new Error("The named process recording must contain its PID pin");
  let release!: () => void;
  let reporting!: () => void;
  const releaseReport = new Promise<void>(resolve => { release = resolve; });
  const reportStarted = new Promise<void>(resolve => { reporting = resolve; });
  const reports: TaskProfile[] = [];
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready", nonce: randomUUID(), pid: process.pid, port: settings.port,
    group: "machine", modules: ["machine"], enabled: true,
  });
  const server = await serveApiApp(settings, createApiApp({
    identity, create: () => createMachineApp({
      fingerprint: { config: host.config, settings: host.settings, options: { outputRoot: join(host.directory, "state") } },
      probes: { config, context: { platform: "linux", procRoot }, report: async profile => {
        reports.push(profile); reporting(); await releaseReport;
      } },
    }),
  }));
  const origin = apiOrigin(settings);
  let closing: Promise<void> | undefined;
  try {
    expect((await fetch(`${origin}${PLANNER_API_PREFIX}${PLANNER_API_PATHS.plan}`, json({}))).status).toBe(404);
    const parent = createRootContext();
    const response = await fetch(`${origin}${START_TASK_PROFILE_PATH}`, json({
      identity: { pipeline_name: "recorded-work", task_name: "composed-profile", run_id: "recorded-run" },
      target: { pid: process.pid, start_ticks: pin.value.start_ticks },
    }, writeTraceContext(parent)));
    expect(response.status).toBe(200);
    const started = StartTaskProfileResponseSchema.parse(await response.json());
    if (started.status !== "started") throw new Error("The configured profile must start its real collector");
    let stopped = false;
    closing = server.stop();
    void closing.then(() => { stopped = true; });
    await reportStarted;
    expect(stopped).toBe(false);
    expect(reports).toHaveLength(1);
    expect(reports[0]!.traceId).toBe(started.traceId);
    expect(reports[0]!.spanId).toBe(started.spanId);
    release();
    await closing;
    expect(stopped).toBe(true);
  } finally {
    release();
    await (closing ?? server.stop());
    await host.cleanup();
  }
}, 30000);

test.skipIf(process.platform !== "linux")("the real machine child writes fingerprints, stops profiles and retains shutdown-only reports", async () => {
  const fixture = await recordedMachineTask();
  try {
    const probes = await loadConfig(join(fixture.root, "config", "host-probes.json"));
    const pin = readProcessIdentity(process.pid, probes.max_proc_bytes, {});
    if (pin.reason !== null) throw new Error("The actual Linux caller must have a verified process pin");
    const date = "2026-11-04";
    const writer = { run_id: `${date}-700`, attempt: fixture.startup.run.attempt,
      pipeline_name: "recorded-work", task_name: "independent-machine", shard: 0, git_sha: "a".repeat(40) };
    const result = await superviseMachineApiTask({
      root: fixture.root, startup: {
        ...fixture.startup, task_profile_memory_enabled: false, task_performance: {
          run_id: writer.run_id, attempt: writer.attempt, git_sha: writer.git_sha,
          pipeline_name: writer.pipeline_name, shard: writer.shard, accounting_days: [date],
        },
      },
      request: async (origin, signal) => {
        const health = await fetch(new URL(API_HEALTH_PATH, origin), { signal });
        const ready = ApiReadySchema.parse((await health.json()).identity);
        expect(ready).toMatchObject({
          group: "machine", modules: ["machine"], nonce: fixture.startup.nonce, port: fixture.startup.server.port,
        });
        expect(ready.pid).not.toBe(process.pid);
        expect((await fetch(`${origin}${PLANNER_API_PREFIX}${PLANNER_API_PATHS.plan}`, { ...json({}), signal })).status).toBe(404);
        const fingerprint = await fetch(origin + FINGERPRINT_PATH, { ...json({
          date, writer: { ...writer, job: null, producer: "telemetry.silicon" },
        }), signal });
        expect(fingerprint.status).toBe(200);
        const written = FingerprintResponseSchema.parse(await fingerprint.json());
        if (written.status !== "written") throw new Error("The real machine child must write its fingerprint");
        expect(written.files).toHaveLength(1);
        const hostUnitId = written.files[0]?.unit_id;
        if (hostUnitId === undefined) throw new Error("The fingerprint receipt must identify its work unit");
        expect(await Bun.file(join(fixture.root, "state", written.files[0]!.path)).exists()).toBe(true);
        const start = async () => {
          const response = await fetch(origin + START_TASK_PROFILE_PATH, { ...json({
            identity: { pipeline_name: writer.pipeline_name, task_name: writer.task_name, run_id: writer.run_id },
            target: { pid: process.pid, start_ticks: pin.value.start_ticks },
          }, writeTraceContext(fixture.startup.run.context)), signal });
          expect(response.status).toBe(200);
          const started = StartTaskProfileResponseSchema.parse(await response.json());
          if (started.status !== "started") throw new Error("The real Linux collector must start");
          return started;
        };
        const first = await start();
        const response = await fetch(origin + STOP_TASK_PROFILE_PATH, { ...json({ handle: first.handle, outcome: "success" }), signal });
        expect(response.status).toBe(200);
        const stopped = StopTaskProfileResponseSchema.parse(await response.json());
        if (stopped.status !== "stopped") throw new Error("Explicit stop must return the actual profile");
        expect(stopped.profile).toMatchObject({ traceId: first.traceId, spanId: first.spanId, outcome: "success", end_reason: "explicit_stop" });
        expect(stopped.profile.machine_available_min_kb).toBeNull();
        expect(stopped.profile.processes.worker.sampled_rss_max_kb).toBeNull();
        const filed = await fetch(origin + RECORD_TASK_PERFORMANCE_PATH, { ...json({
          date, writer, measurement: {
            task_kind: "workflow-task", ...summarizeClosedTaskProfile(stopped.profile), host_unit_id: hostUnitId,
          },
        }), signal });
        expect(filed.status).toBe(200);
        const saved = RecordTaskPerformanceResponseSchema.parse(await filed.json());
        if (saved.status !== "written") throw new Error("The real machine child must record its closed profile");
        expect(saved.row.host_unit_id).toBe(hostUnitId);
        expect(await Bun.file(join(fixture.root, "state", saved.files[0].path)).exists()).toBe(true);
        const interrupted = await start();
        return { pid: ready.pid, stopped: stopped.profile, interrupted };
      },
    });
    expect(() => process.kill(result.pid, 0)).toThrow();
    const [evidence] = await readMachineServerEvidence(fixture.evidence, { run_id: "700", attempt: 3 });
    if (evidence === undefined) throw new Error("The machine child must retain current-task evidence");
    expect(evidence).toMatchObject({ startup: "ready", shutdown: "stopped", exit_code: 0, error_code: null, cleanup_error_code: null });
    expect(evidence.reported_profiles).toHaveLength(2);
    expect(evidence.reported_profiles).toContainEqual(result.stopped);
    const profile = TaskProfileSchema.parse(evidence.reported_profiles.find(value => value.spanId === result.interrupted.spanId));
    expect(profile).toMatchObject({
      traceId: result.interrupted.traceId, outcome: "cancelled", end_reason: "service_stopped",
      parentSpanId: fixture.startup.run.context.spanId,
    });
    expect(profile.sample_count).toBeGreaterThanOrEqual(2);
    expect(profile.samples.at(-1)?.phase).toBe("closing");
    expect(MachineServerEvidenceSchema.safeParse({
      ...evidence, reported_profiles: [{ ...profile, sample_count: profile.sample_count + 1 }],
    }).success).toBe(false);
    const replacement = Bun.serve({ hostname: fixture.startup.server.hostname, port: fixture.startup.server.port, fetch: () => new Response() });
    await replacement.stop(true);
    const logs = await Bun.file(join(fixture.evidence, evidence.log_filename)).text();
    expect(logs).not.toContain('"samples"');
    expect(logs).not.toContain("independent-machine");
  } finally { await fixture.close(); }
}, 30000);

test("shared runMachineTelemetry captures verified fingerprint and records terminal performance without Host Probes", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const stateRoot = join(fixture.root, "state");
    const execution = {
      run_id: `${date}-701`,
      attempt: 1,
      pipeline_name: "shared-telemetry",
      task_name: "sample-task",
      shard: 0,
      git_sha: "c".repeat(40),
      job: "telemetry-job",
    };
    const reported: RecordedOpening[] = [];
    const ok = await runMachineTelemetry({
      root: fixture.root,
      directory: fixture.evidence,
      stateRoot,
      date,
      run: { ...fixture.startup.run, run_id: "701", attempt: 1 },
      execution,
      onOpeningRecorded: opening => { reported.push(opening); },
      executeTask: async () => "done",
    });
    expect(ok.taskError).toBeUndefined();
    expect(ok.result).toBe("done");
    expect(ok.fingerprintStatus).toBe("recorded");
    expect(ok.hostUnitId).toMatch(/^[0-9a-f-]{36}$/);
    expect(ok.machineFiles).toHaveLength(2);
    // The caller was told of the opening once, and it is the first of the files the call returns.
    const [firstFile] = ok.machineFiles;
    if (firstFile === undefined || ok.hostUnitId === null) throw new Error("The opening must be filed and linked");
    expect(reported).toEqual([{ file: firstFile, hostUnitId: ok.hostUnitId }]);
    for (const file of ok.machineFiles) {
      expect(await Bun.file(join(stateRoot, file.path)).exists()).toBe(true);
    }

    const cancelledController = new AbortController();
    const cancelled = await runMachineTelemetry({
      root: fixture.root,
      directory: fixture.evidence,
      stateRoot,
      date,
      run: { ...fixture.startup.run, run_id: "702", attempt: 1 },
      execution: { ...execution, run_id: `${date}-702` },
      signal: cancelledController.signal,
      executeTask: async signal => {
        cancelledController.abort(new DOMException("Cancelled", "AbortError"));
        signal.throwIfAborted();
        return "unreachable";
      },
    });
    expect(cancelled.taskError).toBeDefined();
    expect(cancelled.machineFiles).toHaveLength(2);
  } finally {
    await fixture.close();
  }
}, 30000);

test("shared runMachineTelemetry files the opening under its own task name when given one, and the reading under the guarded task's", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const stateRoot = join(fixture.root, "state");
    const configRoot = join(fixture.root, "config");
    // A runner opens as its job and times one operation of it, so the two names differ.
    const execution = {
      run_id: `${date}-703`, attempt: 1, pipeline_name: "shared-telemetry", task_name: "closed-operation", shard: 0,
      git_sha: "d".repeat(40), job: "opening-job",
    };
    const opened = await runMachineTelemetry({
      root: fixture.root, directory: fixture.evidence, stateRoot, date, run: { ...fixture.startup.run, run_id: "703", attempt: 1 },
      execution, opening_task_name: "opening-job", executeTask: async () => "done",
    });
    expect(opened.fingerprintStatus).toBe("recorded");
    const [fingerprint, reading] = opened.machineFiles;
    if (fingerprint === undefined || reading === undefined) throw new Error("The opening and the reading must both be filed");

    // The opening is verified under the opening's name, and is not the file the guarded task's name would name.
    const input = { stateRoot, configRoot, date, receipt: fingerprint };
    const kept = await readVerifiedHostFingerprintFile({ ...input, execution: { ...execution, task_name: "opening-job" } });
    expect(kept.row).toMatchObject({ task_name: "opening-job", job: "opening-job", run_id: execution.run_id });
    await expect(readVerifiedHostFingerprintFile({ ...input, execution })).rejects.toThrow("differs from the current execution identity");

    // The reading carries the guarded task's name and links to that opening.
    const registration = await loadTaskPerformanceRegistration(join(configRoot, "ledgers.json"));
    const rows = [];
    for await (const file of readPrivateRawDay(stateRoot, registration, date, CurrentTaskPerformanceRowContract)) {
      if (file.receipt.file_id === reading.file_id) rows.push(...file.rows.map(({ row }) => row));
    }
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ task_name: "closed-operation", outcome: "success", host_unit_id: opened.hostUnitId });
    expect(opened.hostUnitId).toBe(kept.receipt.unit_id);
  } finally {
    await fixture.close();
  }
}, 30000);

test.skipIf(process.platform !== "linux")("shared runMachineTelemetry asked to profile reads the task process's CPU and memory, or the machine's alone", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const stateRoot = join(fixture.root, "state");
    const registration = await loadTaskPerformanceRegistration(join(fixture.root, "config", "ledgers.json"));
    const reading = async (number: string, profile: "machine-and-process" | "machine-only") => {
      const recorded = await runMachineTelemetry({
        root: fixture.root, directory: fixture.evidence, stateRoot, date, profile,
        run: { ...fixture.startup.run, run_id: number, attempt: 1 },
        execution: { run_id: `${date}-${number}`, attempt: 1, pipeline_name: "shared-telemetry", task_name: "profiled", shard: 0, git_sha: "a".repeat(40), job: "profiled-job" },
        executeTask: async () => "done",
      });
      expect(recorded.profileStatus).toBe("recorded");
      const receipt = recorded.machineFiles.at(-1);
      for await (const file of readPrivateRawDay(stateRoot, registration, date, CurrentTaskPerformanceRowContract)) {
        if (file.receipt.file_id === receipt?.file_id) return file.rows[0]?.row;
      }
      throw new Error("The reading was not filed");
    };

    expect(await reading("708", "machine-and-process")).toMatchObject({
      machine_memory_available_min_kib: expect.any(Number), machine_memory_total_kib: expect.any(Number),
      worker_rss_peak_kib: expect.any(Number), worker_cpu_time_ms: expect.any(Number),
    });
    expect(await reading("709", "machine-only")).toMatchObject({
      machine_memory_available_min_kib: expect.any(Number), machine_memory_total_kib: expect.any(Number),
      worker_rss_peak_kib: null, worker_cpu_time_ms: null,
    });
  } finally {
    await fixture.close();
  }
}, 60000);

test("shared runMachineTelemetry tells the caller of the opening once it is verified, so a recording that fails afterwards still leaves it, and rejects as it did", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const stateRoot = join(fixture.root, "state");
    const configRoot = join(fixture.root, "config");
    // A file where the task reading's folder must go: the opening is written and verified, and the reading cannot be.
    await mkdir(join(stateRoot, "raw"), { recursive: true });
    await writeFile(join(stateRoot, "raw", "task-performance"), "not a folder");
    const execution = (number: string) => ({
      run_id: `${date}-${number}`, attempt: 1, pipeline_name: "shared-telemetry", task_name: "closed-operation", shard: 0,
      git_sha: "e".repeat(40), job: "opening-job",
    });
    const attempt = async (number: string, onOpeningRecorded?: (opening: RecordedOpening) => void) => {
      let ran = 0;
      const rejection = await runMachineTelemetry({
        root: fixture.root, directory: fixture.evidence, stateRoot, date, run: { ...fixture.startup.run, run_id: number, attempt: 1 },
        execution: execution(number), opening_task_name: "opening-job", executeTask: async () => { ran += 1; return "done"; },
        ...(onOpeningRecorded === undefined ? {} : { onOpeningRecorded }),
      }).then(() => undefined, (error: unknown) => error);
      return { rejection, ran };
    };

    const bare = await attempt("705");
    const reported: RecordedOpening[] = [];
    const told = await attempt("706", opening => { reported.push(opening); });

    // The recording fails the same way whether or not the caller listens, and the guarded task ran once each time.
    expect(bare.rejection).toBeInstanceOf(Error);
    expect(told.rejection).toBeInstanceOf(Error);
    expect((told.rejection as Error).message).toBe((bare.rejection as Error).message);
    expect([bare.ran, told.ran]).toEqual([1, 1]);
    // The opening was reported before that, is the very file a verifier of the run's opening admits, and is on disk.
    const [opening] = reported;
    if (opening === undefined || reported.length !== 1) throw new Error("The opening must be reported exactly once");
    expect(opening.file.path).toMatch(/^raw\/host-fingerprint\//);
    expect(opening.file.unit_id).toBe(opening.hostUnitId);
    expect(await Bun.file(join(stateRoot, opening.file.path)).exists()).toBe(true);
    const kept = await readVerifiedHostFingerprintFile({ stateRoot, configRoot, date, receipt: opening.file, execution: { ...execution("706"), task_name: "opening-job" } });
    expect(kept.receipt.unit_id).toBe(opening.hostUnitId);
  } finally {
    await fixture.close();
  }
}, 60000);

test("shared runMachineTelemetry given the runner's opening captures none, and links its reading to that opening or to none", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const reported: RecordedOpening[] = [];
    // The later operations of one runner: the same run and job, each its own task name.
    const run = (stateRoot: string, task_name: string, linked_opening?: { hostUnitId: string | null }) => runMachineTelemetry({
      root: fixture.root, directory: fixture.evidence, stateRoot, date, run: { ...fixture.startup.run, run_id: "707", attempt: 1 },
      execution: { run_id: `${date}-707`, attempt: 1, pipeline_name: "shared-telemetry", task_name, shard: 0, git_sha: "f".repeat(40), job: "opening-job" },
      opening_task_name: "opening-job", onOpeningRecorded: opening => { reported.push(opening); }, executeTask: async () => "done",
      ...(linked_opening === undefined ? {} : { linked_opening }),
    });
    const stateRoot = join(fixture.root, "state");
    const emptyRoot = join(fixture.root, "unlinked");
    const opened = await run(stateRoot, "first-operation");
    const linked = await run(stateRoot, "second-operation", { hostUnitId: opened.hostUnitId });
    const unlinked = await run(emptyRoot, "second-operation", { hostUnitId: null });

    expect(linked).toMatchObject({ result: "done", fingerprintStatus: "linked", hostUnitId: opened.hostUnitId });
    expect(unlinked).toMatchObject({ result: "done", fingerprintStatus: "linked", hostUnitId: null });
    // Only the first call filed a fingerprint; each later call filed its reading alone.
    expect(reported).toHaveLength(1);
    expect([linked.machineFiles.length, unlinked.machineFiles.length]).toEqual([1, 1]);
    await expect(stat(join(emptyRoot, "raw", "host-fingerprint"))).rejects.toThrow();
    const registration = await loadTaskPerformanceRegistration(join(fixture.root, "config", "ledgers.json"));
    for (const [root, telemetry] of [[stateRoot, linked], [emptyRoot, unlinked]] as const) {
      const rows = [];
      for await (const file of readPrivateRawDay(root, registration, date, CurrentTaskPerformanceRowContract)) {
        if (file.receipt.file_id === telemetry.machineFiles[0]?.file_id) rows.push(...file.rows.map(({ row }) => row));
      }
      expect(rows).toEqual([expect.objectContaining({ task_name: "second-operation", outcome: "success", host_unit_id: telemetry.hostUnitId })]);
    }
  } finally {
    await fixture.close();
  }
}, 60000);

test("one machine session files one opening, then a reading for each task timed on it under that task's own name and outcome", async () => {
  const fixture = await recordedMachineTask();
  try {
    const date = "2026-12-06";
    const stateRoot = join(fixture.root, "state");
    const { opening, readings } = await withMachineSession({
      root: fixture.root, directory: fixture.evidence, stateRoot, date, run: { ...fixture.startup.run, run_id: "710", attempt: 1 },
      execution: { run_id: `${date}-710`, attempt: 1, pipeline_name: "shared-telemetry", shard: 0, git_sha: "b".repeat(40), job: "session-job" },
      use: async session => {
        const opening = await session.captureOpening("session-job");
        const hostUnitId = opening?.hostUnitId ?? null;
        const failed = await session.timeTask({ task_name: "failing-task", hostUnitId, executeTask: async () => { throw new Error("boom"); } });
        const deferred = await session.timeTask({
          task_name: "deferred-task", hostUnitId, outcomeOf: () => "cancelled", executeTask: async () => "later",
        });
        return { opening, readings: [failed, deferred] };
      },
    });
    if (opening === undefined) throw new Error("The opening must be filed");
    expect(readings.map(reading => [reading.result, reading.taskError === undefined, reading.performanceFiles.length, reading.performanceRow?.task_name]))
      .toEqual([[undefined, false, 1, "failing-task"], ["later", true, 1, "deferred-task"]]);

    const registration = await loadTaskPerformanceRegistration(join(fixture.root, "config", "ledgers.json"));
    const rows = [];
    for await (const file of readPrivateRawDay(stateRoot, registration, date, CurrentTaskPerformanceRowContract)) {
      rows.push(...file.rows.map(({ row }) => row));
    }
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ task_name: "failing-task", outcome: "error", host_unit_id: opening.hostUnitId }),
      expect.objectContaining({ task_name: "deferred-task", outcome: "cancelled", host_unit_id: opening.hostUnitId }),
    ]));
  } finally {
    await fixture.close();
  }
}, 60000);

test.skipIf(process.platform !== "linux")("losing the owned machine child does not replay running work", async () => {
  const fixture = await recordedMachineTask();
  const { root } = fixture;
  try {
    await mkdir(join(root, "backend", "var"), { recursive: true });
    const day = "2026-12-06";
    const code = await runRecordingTask({
      root, env: { GITHUB_RUN_ID: "704" },
      configure: () => ({
        execution: { run_id: `${day}-704`, attempt: 1, pipeline_name: "test-pipeline", shard: 0,
          git_sha: "c".repeat(40), accounting_days: [day] },
        memoryEnabled: false,
      }),
      command: [process.execPath, "-e", `
        import { appendFileSync, readFileSync } from "node:fs";
        appendFileSync("work.txt", "started\\n");
        const reply = await fetch(new URL(Bun.argv[1], process.env.IDHAZH_MACHINE_API_ORIGIN), { redirect: "error" });
        const { identity } = await reply.json();
        if (!reply.ok || identity.group !== "machine" || !Number.isSafeInteger(identity.pid) || identity.pid <= 1) {
          throw new Error("Expected the verified Machine child");
        }
        const stat = readFileSync("/proc/" + identity.pid + "/stat", "utf8");
        if (Number(stat.slice(stat.lastIndexOf(")") + 1).trim().split(/\\s+/)[1]) !== process.ppid) {
          throw new Error("Refusing to stop a process not owned by this worker's supervisor");
        }
        process.kill(identity.pid, "SIGKILL");
        appendFileSync("work.txt", "finished\\n");
        process.exitCode = 7;
      `, API_HEALTH_PATH],
    });
    expect(code).toBe(7);
    expect(await readFile(join(root, "work.txt"), "utf8")).toBe("started\nfinished\n");
  } finally { await fixture.close(); }
}, 30000);
