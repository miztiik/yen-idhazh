/** Does recording preserve one verified file per completed task and attempt? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  COUNCIL_TASK_PERFORMANCE_VERSION, CurrentTaskPerformanceRowSchema, GENERATION_TASK_PERFORMANCE_VERSION,
  LEGACY_TASK_PERFORMANCE_VERSION, MachineRamTaskPerformanceRowContract, NATIVE_SERVING_TASK_PERFORMANCE_VERSION,
  ReadTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION, TaskPerformanceRawContracts,
} from "@idhazh/common-contracts";
import type { StoredTaskPerformanceRow } from "@idhazh/common-contracts";
import { FINGERPRINT_PATH } from "@idhazh/host-fingerprints/api";
import { FingerprintResponseSchema } from "@idhazh/host-fingerprints/response";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { RECORD_TASK_PERFORMANCE_PATH, RecordTaskPerformanceResponseSchema, verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import { fixture as fingerprintFixture } from "../../host-fingerprints/test/fixture";
import { createMachineApp } from "../src/api/create-machine-app";
import type { ProbeEvent } from "../src/api/create-probe-event";
import { mountTaskPerformance } from "../src/api/mount-task-performance";
import { serveSamples } from "../src/api/serve-probe-listener";
import {
  SAMPLE_PATH, START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH,
} from "../src/api/server";
import { StartTaskProfileResponseSchema, StopTaskProfileResponseSchema } from "../src/api/task-command-schema";
import { loadConfig } from "../src/config";
import { unavailableTaskCgroup } from "../src/task-cgroup/collect-task-cgroup";
import { parseProcessStat, readProcessIdentity } from "../src/task-profile/process-stat";
import { summarizeClosedTaskProfile } from "../src/task-profile/summarize-closed-profile";

const DAY = "2026-12-31";
const PATH = RECORD_TASK_PERFORMANCE_PATH;
const root = fileURLToPath(new URL("../../../", import.meta.url));
const execution = {
  run_id: `${DAY}-8`, attempt: 2, pipeline_name: "digest", shard: 1, git_sha: "a".repeat(40),
};
const work = {
  date: DAY,
  writer: { ...execution, task_name: "work" },
  measurement: { task_kind: "workflow-task", outcome: "success", elapsed_ms: 10.5, model_calls: 0 },
};
const generation = { "llamacpp:tokens_predicted_total": 43, "llamacpp:tokens_predicted_seconds_total": 1.25 };
const cpuOnly = { ...unavailableTaskCgroup("not_prepared"), reason: null, usage_usec: 25, memory_reason: "configured_off" };
const settings = {
  observability: { memory_profiling_enabled: true },
  ledger: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
} as const;

const options = (outputRoot: string) => ({
  outputRoot, execution: { ...execution, accounting_days: [DAY] }, settings,
  registryPath: join(root, "config", "ledgers.json"),
});
const json = (body: unknown, headers: HeadersInit = {}): RequestInit => ({
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});
const command = (body: unknown, headers?: HeadersInit) => new Request(`http://localhost${PATH}`, json(body, headers));

async function freePort(hostname: string) {
  const reservation = Bun.serve({ hostname, port: 0, fetch: () => new Response() });
  const port = reservation.port!;
  await reservation.stop(true);
  return port;
}

async function written(response: Response) {
  expect(response.status).toBe(200);
  const result = RecordTaskPerformanceResponseSchema.parse(await response.json());
  if (result.status !== "written") throw new Error("Expected one completed Parquet receipt");
  return result;
}

async function writeHistoricalTask(
  outputRoot: string, layout: Exclude<StoredTaskPerformanceRow["version"], typeof TASK_PERFORMANCE_VERSION>
    | "paired-ram" | "ready-work" | "pre-sync-inventory" | "inventory",
) {
  const named = layout === "pre-sync-inventory" || layout === "inventory";
  const ready = named || layout === "ready-work";
  const version = layout === "paired-ram" || ready ? TASK_PERFORMANCE_VERSION : layout;
  const task_name = `recorded-${layout}`;
  const serving = { task_kind: "model-serving", outcome: "success", subject_id: "summary" };
  const measurement = ready ? {
    task_kind: "workflow-task", outcome: "success", elapsed_ms: 10, ...workWindow, completed_count: 7,
    machine_memory_available_min_kib: 4096, machine_memory_total_kib: 8192,
    ...(named ? inventory : {}),
  } : layout === COUNCIL_TASK_PERFORMANCE_VERSION || layout === "paired-ram" ? {
    task_kind: "judge", outcome: "success", subject_id: "summary", elapsed_ms: 10,
    drawn_pairs_per_minute: 3, cgroup_nr_throttled: 0, cgroup_throttled_usec: 0,
    machine_memory_available_min_kib: 4096,
    ...(layout === "paired-ram" ? { machine_memory_total_kib: 8192 } : {}),
  } : {
    ...serving, "llamacpp:prompt_tokens_total": 120, "llamacpp:prompt_seconds_total": 0.5,
    ...(version === GENERATION_TASK_PERFORMANCE_VERSION ? generation : {}),
    ...(version === NATIVE_SERVING_TASK_PERFORMANCE_VERSION ? { machine_memory_available_min_kib: 4096 } : {}),
  };
  const original = version === LEGACY_TASK_PERFORMANCE_VERSION || version === GENERATION_TASK_PERFORMANCE_VERSION ? {
    ...serving, server_prompt_tokens: 120, server_prompt_seconds: 0.5,
    ...(version === GENERATION_TASK_PERFORMANCE_VERSION ? { server_generation_tokens: 43, server_generation_seconds: 1.25 } : {}),
  } : layout === "pre-sync-inventory" ? { ...measurement, server_prompt_tokens: null } : measurement;
  const data = {
    version, date: DAY, task_name, ...original,
    run_id: execution.run_id, pipeline_name: execution.pipeline_name, shard: execution.shard,
  };
  const rowContract = layout === "paired-ram" ? MachineRamTaskPerformanceRowContract
    : TaskPerformanceRawContracts.find(contract => contract.schema.safeParse(data).success);
  if (rowContract === undefined) throw new Error("Expected an original-format schema");
  const row = rowContract.schema.parse(data);
  const ledger = "task-performance" as const;
  const writer = { ...execution, task_name };
  const writerContext = { ...writer, job: null, producer: "host-probes" };
  const context = {
    ledger, outputRoot, writerContext, ledgerSettings: settings.ledger,
    rowContract,
    registryEntry: { name: ledger, family: ledger, grain: "raw-and-compact", prefix: [ledger], lifecycle_status: "active" },
  } as const;
  const raw = await persistLedger<StoredTaskPerformanceRow>({ ...context, rows: [row], period: { tier: "raw", covers: DAY } });
  const file = raw.status === "written" ? raw.files[0] : undefined;
  if (file?.unit_id === undefined) throw new Error("Expected the original raw receipt");
  if (version !== LEGACY_TASK_PERFORMANCE_VERSION) return { request: { date: DAY, writer, measurement }, row, file };
  const identity = {
    ledger, covers: DAY, unit_id: file.unit_id, run_id: writer.run_id, attempt: writer.attempt,
    job: null, pipeline_name: writer.pipeline_name, task_name, shard: writer.shard,
  };
  const packed = await persistLedger<StoredTaskPerformanceRow>({
    ...context, rows: [{ identity, row }],
    period: { tier: "compact", period: "monthly", covers: DAY.slice(0, 7), builtFrom: 1 },
  });
  const pack = packed.status === "written" ? packed.files[0] : undefined;
  if (pack === undefined) throw new Error("Expected an original-format packed file");
  return { request: { date: DAY, writer, measurement }, row, file, pack };
}

const workWindow = {
  work_window: "ready-work", completed_count: 0,
  started_at: `${DAY}T00:00:00Z`, finished_at: `${DAY}T00:00:00.010Z`,
};
const inventory = {
  process_inventory_coverage: "complete",
  process_measurements: [{ role: "digest-worker", slot: 0, cpu_time_ms: 10, rss_peak_sampled_kib: null }],
};
test.each([
  COUNCIL_TASK_PERFORMANCE_VERSION, NATIVE_SERVING_TASK_PERFORMANCE_VERSION,
  "paired-ram", "ready-work", "pre-sync-inventory", "inventory",
] as const)(
  "a %s file keeps its original receipt and can coexist with a work-window file", async layout => {
    const outputRoot = await mkdtemp(join(tmpdir(), "idhazh-recorded-task-"));
    const config = await loadConfig();
    const launch = options(outputRoot);
    const recorder = mountTaskPerformance(config.max_request_body_bytes, launch, () => {});
    try {
      const { request, row, file } = await writeHistoricalTask(outputRoot, layout);
      const current = await written(await recorder.fetch(command({
        ...work, measurement: { ...work.measurement, ...workWindow, ...inventory },
      })));
      expect(current.row).toMatchObject({ version: TASK_PERFORMANCE_VERSION, ...workWindow, ...inventory });
      const retry = await written(await recorder.fetch(command({ ...request, measurement: {
        work_window: null, completed_count: null, process_measurements: null, process_inventory_coverage: null,
        task_cgroup: null, ...request.measurement,
      } })));
      expect(retry).toEqual({ status: "written", row: ReadTaskPerformanceRowSchema.parse(row), files: [file] });
      const named = layout === "pre-sync-inventory" || layout === "inventory";
      const ready = named || layout === "ready-work";
      expect(retry.row).toMatchObject({
        version: row.version, machine_memory_total_kib: layout === "paired-ram" || ready ? 8192 : null,
        work_window: ready ? "ready-work" : null, completed_count: ready ? 7 : null,
        process_measurements: named ? inventory.process_measurements : null, task_cgroup: null,
      });
      const savedReply = RecordTaskPerformanceResponseSchema.parse({ status: "written", row, files: [file] });
      expect(savedReply).toEqual(retry);
      await verifyTaskPerformanceReceipt({
        outputRoot, registryPath: launch.registryPath, writer: request.writer, row: retry.row, receipt: retry.files[0],
      });
      expect((await recorder.fetch(command({ ...request, measurement: {
        ...request.measurement, machine_memory_total_kib: 16384,
      } }))).status).toBe(409);
      if (ready) {
        expect((await recorder.fetch(command({ ...request, measurement: {
          ...request.measurement, task_cgroup: cpuOnly,
        } }))).status).toBe(409);
      }
      if (layout !== NATIVE_SERVING_TASK_PERFORMANCE_VERSION) {
        expect((await recorder.fetch(command({ ...request, measurement: {
          ...request.measurement, ...workWindow,
        } }))).status).toBe(409);
      }
      if (layout === "ready-work") {
        expect((await recorder.fetch(command({ ...request, measurement: {
          ...request.measurement, ...inventory,
        } }))).status).toBe(409);
      }
    } finally {
      await recorder.close();
      await rm(outputRoot, { recursive: true, force: true });
    }
  }, 30000,
);

test.each(["completed_count", "process_inventory_coverage"] as const)(
  "a same-stamp file missing only %s is not an older layout", async missing => {
    const outputRoot = await mkdtemp(join(tmpdir(), "idhazh-partial-task-layout-"));
    const config = await loadConfig();
    const recorder = mountTaskPerformance(config.max_request_body_bytes, options(outputRoot), () => {});
    const { [missing]: _missing, ...columns } = CurrentTaskPerformanceRowSchema.shape;
    const { attempt: _attempt, git_sha: _revision, ...identity } = work.writer;
    const schema = z.strictObject(columns);
    const ledger = "task-performance";
    try {
      const raw = await persistLedger({
        ledger, rowContract: { schema, schemaVersion: TASK_PERFORMANCE_VERSION }, outputRoot,
        registryEntry: { name: ledger, family: ledger, grain: "raw-and-compact", prefix: [ledger], lifecycle_status: "active" },
        ledgerSettings: settings.ledger, period: { tier: "raw", covers: DAY },
        writerContext: { ...work.writer, job: null, producer: "host-probes" },
        rows: [schema.parse({ ...identity, ...work.measurement, version: TASK_PERFORMANCE_VERSION, date: DAY })],
      });
      expect(raw.status).toBe("written");
      expect((await recorder.fetch(command(work))).status).toBe(500);
    } finally {
      await recorder.close();
      await rm(outputRoot, { recursive: true, force: true });
    }
  }, 30000,
);

test("Task Performance refuses foreign commands and fails closed on damaged evidence", async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), "idhazh-task-recording-"));
  const config = await loadConfig();
  const events: ProbeEvent[] = [];
  const writeEvent = (event: ProbeEvent) => { events.push(event); };
  const unconfigured = mountTaskPerformance(config.max_request_body_bytes, undefined, writeEvent);
  const { fetch: handler, close } = mountTaskPerformance(config.max_request_body_bytes, options(outputRoot), writeEvent);
  try {
    expect((await unconfigured.fetch(command(work))).status).toBe(403);
    const refused = [
      command({ ...work, writer: { ...work.writer, producer: "other", job: null } }),
      command({ ...work, outputRoot: "PRIVATE_DESTINATION" }),
      command({ ...work, measurement: { ...work.measurement, run_id: execution.run_id, samples: [] } }),
      command({ ...work, measurement: { ...work.measurement, version: TASK_PERFORMANCE_VERSION } }),
      command({ ...work, measurement: { ...work.measurement, "llamacpp:prompt_seconds_total": 4 } }),
      command({ ...work, measurement: { ...work.measurement, ...generation } }),
      command({ ...work, measurement: {
        task_kind: "model-serving", outcome: "success", subject_id: "summary",
        model_load_ms: 1, "llamacpp:tokens_predicted_total": generation["llamacpp:tokens_predicted_total"],
      } }),
      command({ ...work, measurement: { ...work.measurement, elapsed_ms: "10.5" } }),
      new Request(`http://localhost${PATH}`, {
        ...json(work), body: JSON.stringify(work).replace('"elapsed_ms":10.5', '"elapsed_ms":1e309'),
      }),
      command(work, { Origin: "http://localhost" }),
    ];
    for (const request of refused) expect((await handler(request)).status).toBe(400);
    for (const change of [
      { run_id: `${DAY}-9` }, { attempt: 1 }, { pipeline_name: "another-pipeline" },
      { shard: 0 }, { git_sha: "b".repeat(40) },
    ]) expect((await handler(command({ ...work, writer: { ...work.writer, ...change } }))).status).toBe(403);
    expect((await handler(command({ ...work, date: "2027-01-01" }))).status).toBe(403);
    expect((await handler(command({ ...work, extra: "x".repeat(config.max_request_body_bytes) }))).status).toBe(413);
    await expect(lstat(join(outputRoot, "raw"))).rejects.toMatchObject({ code: "ENOENT" });
    const recorded = await written(await handler(command(work)));
    expect(recorded.row).toMatchObject(work.measurement);
    expect(events.at(-1)?.data).toEqual({ operation: "record-task-performance", outcome: "written" });
    const path = join(outputRoot, recorded.files[0].path);
    await writeFile(path, "PRIVATE_INVALID_PARQUET");
    const failed = await handler(command(work));
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: "Task performance persistence failed" });
    expect(await readFile(path, "utf8")).toBe("PRIVATE_INVALID_PARQUET");
    expect(events.at(-1)).toMatchObject({ type: "host_probe_failed", data: { code: "HOST_PROBE_FAILED" } });
    expect(JSON.stringify(events)).not.toMatch(/PRIVATE_|host_unit_id|elapsed_ms|\.parquet/);
  } finally {
    await Promise.all([unconfigured.close(), close()]);
    await rm(outputRoot, { recursive: true, force: true });
  }
});

test("recording respects a paused ledger; memory off still records measured time", async () => {
  const outputRoot = await mkdtemp(join(tmpdir(), "idhazh-task-recording-controls-"));
  const config = await loadConfig();
  const events: ProbeEvent[] = [];
  const writeEvent = (event: ProbeEvent) => { events.push(event); };
  const launch = options(outputRoot);
  const registryPath = join(outputRoot, "paused-registry.json");
  await Bun.write(registryPath, JSON.stringify({ families: [{
    name: "task-performance", lifecycle_status: "paused",
    ledgers: [{ name: "task-performance", grain: "raw-and-compact", prefix: ["task-performance"] }],
  }] }));
  const paused = mountTaskPerformance(config.max_request_body_bytes, { ...launch, registryPath }, writeEvent);
  const memoryOff = mountTaskPerformance(config.max_request_body_bytes, {
    ...launch, settings: { ...settings, observability: { ...settings.observability, memory_profiling_enabled: false } },
  }, writeEvent);
  try {
    expect(await (await paused.fetch(command(work))).json()).toEqual({
      status: "skipped", reason: "ledger_not_active", row: null, files: [],
    });
    expect(events.map(event => event.data)).toEqual([
      { operation: "record-task-performance", outcome: "skipped" },
    ]);
    await expect(lstat(join(outputRoot, "raw"))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await memoryOff.fetch(command({ ...work, measurement: { ...work.measurement, worker_rss_peak_kib: 1 } }))).status)
      .toBe(400);
    expect((await memoryOff.fetch(command({ ...work, measurement: {
      ...work.measurement, machine_memory_available_min_kib: 1, machine_memory_total_kib: 2,
    } }))).status).toBe(400);
    const ready = {
      ...work.measurement, work_window: "ready-work",
      started_at: `${DAY}T00:00:00Z`, finished_at: `${DAY}T00:00:00.010Z`,
    };
    expect((await memoryOff.fetch(command({ ...work, measurement: {
      ...ready, task_cgroup: { ...cpuOnly, memory_reason: null, memory_baseline_bytes: 0 },
    } }))).status).toBe(400);
    const recorded = await written(await memoryOff.fetch(command({
      ...work, measurement: { ...ready, task_cgroup: cpuOnly },
    })));
    expect(recorded.row)
      .toMatchObject({ elapsed_ms: work.measurement.elapsed_ms, worker_rss_peak_kib: null,
        machine_memory_available_min_kib: null, machine_memory_total_kib: null, task_cgroup: cpuOnly });
    await verifyTaskPerformanceReceipt({
      outputRoot, registryPath: launch.registryPath, writer: work.writer, row: recorded.row, receipt: recorded.files[0],
    });
  } finally {
    await Promise.all([paused.close(), memoryOff.close()]);
    await rm(outputRoot, { recursive: true, force: true });
  }
});

test("a listener restart returns the original receipt, refuses unequal evidence and preserves both tasks", async () => {
  const host = await fingerprintFixture();
  const outputRoot = join(host.directory, "state");
  const config = await loadConfig();
  const launch = options(outputRoot);
  const standalone = serveSamples({ ...config, listen_port: await freePort(config.listen_host) }, { writeEvent() {} }, launch);
  const post = (body: unknown) => fetch(new URL(PATH, standalone.url), json(body));
  const serving = {
    ...work, writer: { ...work.writer, task_name: "serve-summarizer" },
    measurement: {
      task_kind: "model-serving", outcome: "success", subject_id: "summary", model_load_ms: 125.5, ...generation,
      "llamacpp:n_tokens_max": 913,
    },
  };
  const judging = { ...work, writer: { ...work.writer, task_name: "judge-test" }, measurement: {
    task_kind: "judge", subject_id: "test", outcome: "cancelled", elapsed_ms: 67_000,
    drawn_pairs_per_minute: 3, cgroup_nr_throttled: 7, cgroup_throttled_usec: 1000,
    machine_cpu_busy_pct: 75, machine_cpu_steal_pct: 2,
  } };
  try {
    const sample = await fetch(new URL(SAMPLE_PATH, standalone.url));
    expect(sample.status).toBe(200);
    await sample.json();
    const start = (pin: { pid: number; start_ticks: string }) => fetch(new URL(START_TASK_PROFILE_PATH, standalone.url), json({
      identity: { pipeline_name: execution.pipeline_name, task_name: "test-profile", run_id: execution.run_id },
      target: pin,
    }));
    const pin = readProcessIdentity(process.pid, config.max_proc_bytes, {});
    if (pin.reason === null) {
      const startReply = StartTaskProfileResponseSchema.parse(await (await start({
        pid: pin.value.pid, start_ticks: pin.value.start_ticks,
      })).json());
      if (startReply.status !== "started") throw new Error("The instrumented standalone listener did not start a profile");
      const stopReply = StopTaskProfileResponseSchema.parse(await (await fetch(new URL(STOP_TASK_PROFILE_PATH, standalone.url),
        json({ handle: startReply.handle, outcome: "success" }))).json());
      expect(stopReply.status).toBe("stopped");
    } else {
      if (process.platform === "linux") throw new Error("The live Linux worker must have a verified process pin");
      expect((await start({ pid: process.pid, start_ticks: "1" })).status).toBe(409);
      expect((await fetch(new URL(STOP_TASK_PROFILE_PATH, standalone.url),
        json({ handle: randomUUID(), outcome: "success" }))).status).toBe(404);
    }

    const legacy = await writeHistoricalTask(outputRoot, LEGACY_TASK_PERFORMANCE_VERSION);
    const former = await writeHistoricalTask(outputRoot, GENERATION_TASK_PERFORMANCE_VERSION);
    if (legacy.pack === undefined) throw new Error("Expected an original-format packed receipt");
    const legacyPath = join(outputRoot, legacy.file.path);
    const legacyBytes = await readFile(legacyPath);
    const packedPath = join(outputRoot, legacy.pack.path);
    const packedBytes = await readFile(packedPath);
    const [first, concurrent, sibling] = await Promise.all([post(work).then(written), post(work).then(written), post(serving).then(written)]);
    expect(concurrent).toEqual(first);
    expect(sibling.row).toMatchObject(serving.measurement);
    const judged = await written(await post(judging));
    expect(judged.row).toMatchObject(judging.measurement);
    expect(sibling.files[0].unit_id).not.toBe(first.files[0].unit_id);
    const firstPath = join(outputRoot, first.files[0].path);
    const originalBytes = await readFile(firstPath);
    const discarded = await post(work);
    expect(discarded.status).toBe(200);
    await discarded.body?.cancel();
    await standalone.stop();

    const procRoot = join(host.directory, "proc");
    const fixture = await Bun.file(new URL("../../../tests/fixtures/host-probes/process-inputs.json", import.meta.url)).json();
    const stat = fixture.stat.replace("4242 ", `${process.pid} `);
    const processDir = join(procRoot, String(process.pid));
    await mkdir(processDir, { recursive: true });
    await Promise.all([
      Bun.write(join(processDir, "stat"), stat),
      Bun.write(join(processDir, "status"), fixture.status),
      Bun.write(join(procRoot, "meminfo"), Bun.file(new URL("../../../tests/fixtures/host-probes/meminfo.txt", import.meta.url))),
    ]);
    const recordedPin = parseProcessStat(process.pid, stat);
    if (recordedPin.reason !== null) throw new Error("Invalid recorded process pin");
    const listener = await loadHonoSettings(root, "machine");
    listener.port = await freePort(listener.hostname);
    const composed = await serveApiApp(listener, createApiApp({
      identity: { event: "typescript_api_ready", nonce: randomUUID(), pid: process.pid,
        port: listener.port, group: "machine", modules: ["machine"], enabled: true },
      create: () => createMachineApp({
        fingerprint: { config: host.config, settings: host.settings, options: {
          outputRoot, registryPath: join(root, "config", "ledgers.json"), inspection: host.inspection,
        } },
        recording: launch,
        probes: { config, context: { platform: "linux", procRoot }, report() {},
          taskCgroup: { source: "setup_denied", work: "digest-work" }, diagnostics: { writeEvent() {} } },
      }),
    }));
    const origin = apiOrigin(listener);
    const record = (body: unknown) => fetch(`${origin}${PATH}`, json(body));
    try {
      expect((await fetch(`${origin}${SAMPLE_PATH}`)).status).toBe(200);
      const started = StartTaskProfileResponseSchema.parse(await (await fetch(`${origin}${START_TASK_PROFILE_PATH}`, json({
        identity: { pipeline_name: execution.pipeline_name, task_name: "profiled-stage", run_id: execution.run_id },
        target: { pid: recordedPin.value.pid, start_ticks: recordedPin.value.start_ticks },
        measure_task_cgroup: true,
      }))).json());
      if (started.status !== "started") throw new Error("The instrumented composed listener did not start a profile");
      const stopped = StopTaskProfileResponseSchema.parse(await (await fetch(`${origin}${STOP_TASK_PROFILE_PATH}`,
        json({ handle: started.handle, outcome: "cancelled" }))).json());
      if (stopped.status !== "stopped") throw new Error("The composed listener did not return a closed profile");
      expect(stopped.profile.config).toMatchObject({ enabled: true, memory_enabled: true, machine_memory_enabled: true });
      expect(stopped.profile.task_cgroup).toEqual(unavailableTaskCgroup("setup_denied"));
      expect(stopped.profile.machine_available_min_kb).not.toBeNull();
      const replay = await written(await record({ ...work, measurement: { ...work.measurement, subject_id: null } }));
      expect(replay).toEqual(first);
      expect((await record({ ...work, measurement: { ...work.measurement, elapsed_ms: 10.75 } })).status).toBe(409);
      expect(await readFile(firstPath)).toEqual(originalBytes);
      expect(await written(await record(serving))).toEqual(sibling);
      expect((await record({ ...serving, measurement: {
        ...serving.measurement, "llamacpp:tokens_predicted_seconds_total": generation["llamacpp:tokens_predicted_seconds_total"] + 1,
      } })).status).toBe(409);
      const historical = await written(await record({ ...legacy.request, measurement: {
        ...legacy.request.measurement, "llamacpp:tokens_predicted_total": null, "llamacpp:tokens_predicted_seconds_total": null,
      } }));
      expect(historical).toEqual({ status: "written", row: ReadTaskPerformanceRowSchema.parse(legacy.row), files: [legacy.file] });
      const historicalGeneration = await written(await record(former.request));
      expect(historicalGeneration).toEqual({ status: "written", row: ReadTaskPerformanceRowSchema.parse(former.row), files: [former.file] });
      expect((await record({ ...legacy.request, measurement: { ...legacy.request.measurement, ...generation } })).status)
        .toBe(409);
      expect(await readFile(legacyPath)).toEqual(legacyBytes);

      const fingerprint = FingerprintResponseSchema.parse(await (await fetch(`${origin}${FINGERPRINT_PATH}`, json({
        date: DAY, writer: { ...execution, job: null, task_name: "capture-runner", producer: "telemetry.silicon" },
      }))).json());
      if (fingerprint.status !== "written" || !fingerprint.files[0]?.unit_id) throw new Error("Expected a verified host capture");
      const profile = summarizeClosedTaskProfile(stopped.profile);
      const profiled = { ...work, writer: { ...work.writer, task_name: stopped.profile.identity.task_name },
        measurement: {
          task_kind: "workflow-task", work_window: "ready-work", ...profile,
          host_unit_id: fingerprint.files[0].unit_id,
        } };
      expect((await record({ ...profiled, measurement: { ...profiled.measurement, host_unit_id: first.files[0].unit_id } })).status)
        .toBe(400);
      const closed = await written(await record(profiled));
      expect(closed.row).toMatchObject(profiled.measurement);
      expect(closed.row).not.toHaveProperty("samples");
      expect(closed.row).toMatchObject({
        version: TASK_PERFORMANCE_VERSION,
        machine_memory_available_min_kib: 8192000, machine_memory_total_kib: 16384256,
      });

      await composed.stop(true);
      const laterExecution = { ...launch.execution, attempt: execution.attempt + 1 };
      const later = mountTaskPerformance(config.max_request_body_bytes, { ...launch, execution: laterExecution }, () => {});
      let higherAttempt;
      try {
        const writer = { ...work.writer, attempt: laterExecution.attempt };
        expect((await later.fetch(command({ ...work, writer, measurement: {
          ...work.measurement, host_unit_id: fingerprint.files[0].unit_id,
        } }))).status).toBe(400);
        higherAttempt = await written(await later.fetch(command({ ...work, writer, measurement: {
          ...work.measurement, elapsed_ms: 20.25,
        } })));
        expect(higherAttempt.files[0].unit_id).toBe(first.files[0].unit_id);
        expect(higherAttempt.files[0].file_id).not.toBe(first.files[0].file_id);
      } finally { await later.close(); }
      const python = Bun.spawnSync([process.env.IDHAZH_PYTHON ?? "python",
        fileURLToPath(new URL("./read-task-performance.py", import.meta.url)), outputRoot], {
        cwd: root, env: { ...process.env, PYTHONPATH: join(root, "backend") }, timeout: 60000,
        stdin: new TextEncoder().encode(JSON.stringify({
          results: [first, sibling, judged, closed, historical, historicalGeneration, higherAttempt],
          historical_pack: legacy.pack,
        })),
      });
      expect(python.exitCode, python.stderr.toString()).toBe(0);
      expect(await readFile(packedPath)).toEqual(packedBytes);
    } finally { await composed.stop(true); }
  } finally {
    await standalone.stop(true);
    await host.cleanup();
  }
}, 120000);
