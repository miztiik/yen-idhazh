/** Exercise real in-process machine handlers and immutable digest receipts. */
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  createChildContext, createRootContext, HOST_FINGERPRINT_PRODUCER, HOST_HARDWARE_VERSION, HostHardwareRowSchema,
} from "@idhazh/common-contracts";
import { createSampleHandler, START_ITEM_WINDOW_PATH, STOP_ITEM_WINDOW_PATH } from "@idhazh/host-probes/api";
import { loadConfig } from "@idhazh/host-probes/config";
import { verifyHostFingerprintFile } from "@idhazh/host-probes/machine-telemetry";
import { CollectorInputSchema } from "@idhazh/host-probes/profile";
import { StartItemWindowSchema, StopTaskProfileSchema } from "@idhazh/host-probes/profile-commands";
import { persistLedger } from "@idhazh/ledger-file-writer";
import {
  createTaskPerformanceHandler, RECORD_TASK_PERFORMANCE_PATH, TASK_PERFORMANCE_PRODUCER, verifyTaskPerformanceReceipt,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { ItemWindowCollector } from "../../host-probes/src/task-profile/item-window-collector";
import { ITEM_WINDOW_VERSION } from "../../host-probes/src/task-profile/item-window-schema";
import { createDigestMachine } from "../src/record-digest-performance";
import { observeDigestItemWindows } from "../src/observe-digest-item-window";
import { beginDigestWork, finalizedDigestCount } from "../src/record-digest-work";
import { recordDigestServing } from "../src/record-digest-serving";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { recordDigestOperationTotals } from "../src/record-digest-operation-totals";
import { retainDigestPerformanceFile } from "../src/retain-digest-performance";
import { readDigestTaskReceipt } from "../src/read-digest-task-receipt";
import { DigestPerformanceCompletedEventSchema } from "@idhazh/digest-worker/performance-event";

test("records verified work and observed serving receipts without network access", async () => {
  const root = resolve("../..");
  const directory = join(process.cwd(), `.digest-performance-${randomUUID()}`);
  const stateRoot = join(directory, "state");
  const procRoot = join(directory, "proc");
  const pid = process.pid;
  const date = "2026-12-19";
  const execution = {
    run_id: `${date}-123`, attempt: 1, pipeline_name: "digest", shard: 2,
    git_sha: "a".repeat(40), accounting_days: [date], runner_job: "work",
  };
  await mkdir(join(procRoot, String(pid)), { recursive: true });
  const fields = Array.from({ length: 20 }, () => "0");
  fields[0] = "R"; fields[11] = "2"; fields[19] = "42";
  await writeFile(join(procRoot, String(pid), "stat"), `${pid} (digest test) ${fields.join(" ")}\n`);
  await writeFile(join(procRoot, "stat"), "cpu 2 0 2 2 0 0 0 0 0 0\n");
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  probes.task_profile.enabled = true;
  probes.task_profile.memory_enabled = false;
  probes.task_profile.machine_memory_enabled = false;
  const handler = createSampleHandler(probes, { platform: "linux", procRoot }, () => {},
    { writeEvent: () => {} }, { work: "digest-work", source: "not_prepared" });
  const settings = await loadTaskPerformanceSettings(join(root, "config", "idhazh.json"));
  const recorder = createTaskPerformanceHandler({
    maxRequestBodyBytes: probes.max_request_body_bytes,
    recording: {
      outputRoot: stateRoot, execution,
      settings,
      registryPath: join(root, "config", "ledgers.json"),
    },
    report: () => {},
  });
  try {
    const openingExecution = {
      run_id: execution.run_id, attempt: execution.attempt, pipeline_name: "digest", task_name: "work",
      shard: execution.shard, git_sha: execution.git_sha, job: "work",
    };
    const hostRow = HostHardwareRowSchema.parse({
      version: HOST_HARDWARE_VERSION, date, run_id: execution.run_id, job: "work",
      pipeline_name: "digest", task_name: "work", shard: execution.shard, cpu_model: "Recorded CPU",
    });
    const host = await persistLedger({
      ledger: "host-fingerprint", rowContract: { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION },
      rows: [hostRow], writerContext: { ...openingExecution, producer: HOST_FINGERPRINT_PRODUCER },
      outputRoot: stateRoot, ledgerSettings: settings.ledger, period: { tier: "raw", covers: date },
      registryEntry: {
        name: "host-fingerprint", family: "host-fingerprint", grain: "raw-and-compact",
        lifecycle_status: "active", prefix: ["host-fingerprint"],
      },
    });
    if (host.status !== "written" || host.files[0] === undefined) throw new Error("Opening fixture must persist");
    const machine = await createDigestMachine({
      origin: "http://127.0.0.1:8788", stateRoot, registryPath: join(root, "config", "ledgers.json"),
      execution, date, timeoutMs: probes.task_profile.lifecycle_timeout_ms,
      maxResponseBytes: probes.max_request_body_bytes * (probes.task_profile.max_retained_samples + 1),
      context: createRootContext(),
      opening: { receipt: host.files[0], execution: openingExecution, configRoot: join(root, "config") },
      dispatch: request => new URL(request.url).pathname === RECORD_TASK_PERFORMANCE_PATH
        ? recorder.fetch(request) : handler(request),
    });
    expect(machine.cpuModel).toBe("Recorded CPU");
    expect(await readDigestTaskReceipt(machine, "work", stateRoot)).toBeUndefined();
    const hostReceipt = host.files[0];
    const retainedHost = await retainDigestPerformanceFile({
      stateRoot, outputRoot: join(directory, "retained"), receipt: hostReceipt,
      verify: outputRoot => verifyHostFingerprintFile({
        stateRoot: outputRoot, configRoot: join(root, "config"), date, execution: openingExecution, receipt: hostReceipt,
      }),
    });
    expect(retainedHost.file_sha256).toBe(createHash("sha256").update(
      await readFile(join(directory, "retained", ...hostReceipt.path.split("/"))),
    ).digest("hex"));
    const target = { pid, start_ticks: "42" };
    const alreadyCancelled = new AbortController();
    alreadyCancelled.abort();
    await expect(beginDigestWork({
      machine, signal: alreadyCancelled.signal, target,
      inventory: { processes: [{ role: "digest-worker", slot: 0, pin: target }] },
    })).rejects.toThrow();
    const work = await beginDigestWork({
      machine, signal: new AbortController().signal, target,
      inventory: { accept_late: true, processes: [
        { role: "digest-worker", slot: 0, pin: target },
        { role: "machine-api", slot: 0, pin: null },
        { role: "command-supervisor", slot: 0, pin: null },
        { role: "model-server", slot: 0, pin: null },
      ] },
    });
    expect(work.profileStatus).toBe("started");
    expect(await work.registerProcess({ role: "text-analysis-worker", slot: 0, pin: null }))
      .toEqual({ status: "registered" });
    work.observeModelCall({
      call: "summary", elapsedMs: 125, budgetTokens: 100,
      readings: {
        inputTokens: 90, outputTokens: 42, cachedTokens: 25, prefillMs: 20, decodeMs: 30,
        finishReason: "stop", replyChars: 140, slotId: null, kvTokensAtStart: null, prefixShared: true,
      },
    });
    const saved = await work.close("success", finalizedDigestCount({ completed: 3, abandoned: 1 }));
    expect(saved.issues).toEqual([]);
    expect(saved.profileEvidence?.opened.spanId).toBe(saved.profileEvidence?.closed.profile.spanId);
    expect(saved.receipt.status).toBe("written");
    if (saved.receipt.status !== "written") throw new Error("Work must have a receipt");
    expect(saved.receipt.row).toMatchObject({
      task_name: "work", shard: 2, completed_count: 2, work_window: "ready-work",
      model_calls: 1, tokens_in: 90, tokens_out: 42, model_seconds: 0.05,
      process_inventory_coverage: "partial", task_cgroup: { reason: "not_prepared" }, host_unit_id: host.files[0].unit_id,
    });
    expect(saved.receipt.row.process_measurements?.map(row => row.role)).toContain("digest-worker");
    expect(saved.receipt.row.process_measurements?.map(row => row.role)).toContain("text-analysis-worker");
    const recovered = await readDigestTaskReceipt(machine, "work", stateRoot);
    expect(recovered).toEqual(saved.receipt);
    await expect(readDigestTaskReceipt({
      ...machine, execution: { ...machine.execution, git_sha: "b".repeat(40) },
    }, "work", stateRoot)).rejects.toThrow();
    const recordedWork = saved.receipt;
    const taskReceipt = recordedWork.files[0];
    const taskPath = join(stateRoot, ...taskReceipt.path.split("/"));
    const original = await readFile(taskPath);
    try {
      await writeFile(taskPath, Buffer.from("corrupt"));
      await expect(readDigestTaskReceipt(machine, "work", stateRoot)).rejects.toThrow();
    } finally {
      await writeFile(taskPath, original);
    }
    const retainedTask = await retainDigestPerformanceFile({
      stateRoot, outputRoot: join(directory, "retained"), receipt: taskReceipt,
      verify: outputRoot => verifyTaskPerformanceReceipt({
        outputRoot, registryPath: join(root, "config", "ledgers.json"),
        writer: {
          run_id: execution.run_id, attempt: execution.attempt, pipeline_name: execution.pipeline_name,
          task_name: "work", shard: execution.shard, git_sha: execution.git_sha,
        }, row: recordedWork.row, receipt: taskReceipt,
      }),
    });
    const event = {
      event: "digest_performance_completed", source_root: "performance",
      completed_files: [{
        ...retainedTask, writer: { ...openingExecution, job: null, producer: TASK_PERFORMANCE_PRODUCER },
        date, shard: execution.shard,
      }],
      work_observation: {
        profile_status: saved.profileStatus, row: saved.receipt.row,
        profile_evidence: saved.profileEvidence, issue_count: saved.issues.length,
      },
    };
    expect(DigestPerformanceCompletedEventSchema.safeParse(event).success).toBe(true);
    expect(DigestPerformanceCompletedEventSchema.safeParse({
      ...event, completed_files: [{ ...event.completed_files[0], file_sha256: "invalid" }],
    }).success).toBe(false);
    expect(DigestPerformanceCompletedEventSchema.safeParse({
      ...event, completed_files: [{ ...event.completed_files[0], shard: 99 }],
    }).success).toBe(false);
    await expect(work.close("success", 2)).rejects.toThrow();
    expect(() => finalizedDigestCount({ completed: 1, abandoned: 2 })).toThrow();

    const capture = {
      subjectId: "summarizer", outcome: "success" as const, startedAt: "2026-12-19T10:00:00Z",
      finishedAt: "2026-12-19T10:01:00Z", modelLoadMs: null, promptTokens: 7, promptSeconds: 1.5,
      generationTokens: null, generationSeconds: null, contextPeakTokens: null,
    };
    const serving = await recordDigestServing({ machine, capture });
    expect(serving?.status).toBe("written");
    if (serving?.status !== "written") throw new Error("Serving must have a receipt");
    expect(serving.row).toMatchObject({
      task_name: "serve-summarizer", task_kind: "model-serving", elapsed_ms: null,
      "llamacpp:prompt_tokens_total": 7, "llamacpp:prompt_seconds_total": 1.5,
      model_calls: null, model_load_ms: null,
    });
    await expect(recordDigestServing({
      machine, capture: { ...capture, promptSeconds: null },
    })).rejects.toThrow();
    expect(await recordDigestServing({
      machine, capture: { ...capture, promptTokens: null, promptSeconds: null },
    })).toBeUndefined();

    const operations = measureDigestOperations(machine.context);
    for (let call = 0; call < 2; call += 1) {
      await operations.observe("score-faithfulness-window", new AbortController().signal, async () => ({
        value: null, observation: { operation: createChildContext(machine.context), outcome: "success" },
      }));
    }
    const totals = await recordDigestOperationTotals(machine, operations, stateRoot, false);
    expect(totals).toHaveLength(1);
    const total = totals[0];
    if (total?.receipt?.status !== "written") throw new Error("Repeated operation must have one receipt");
    expect(total.receipt.row).toMatchObject({
      task_name: "score-faithfulness-window", started_at: null, finished_at: null,
      model_calls: null, model_seconds: null,
    });
    const operationReceipt = total.receipt;
    const operationWriter = {
      run_id: execution.run_id, attempt: execution.attempt, pipeline_name: execution.pipeline_name,
      task_name: "score-faithfulness-window", shard: execution.shard, git_sha: execution.git_sha,
    };
    const retainedRoot = join(directory, "retained");
    await retainDigestPerformanceFile({
      stateRoot, outputRoot: retainedRoot, receipt: operationReceipt.files[0],
      verify: outputRoot => verifyTaskPerformanceReceipt({
        outputRoot, registryPath: join(root, "config", "ledgers.json"),
        writer: operationWriter, row: operationReceipt.row, receipt: operationReceipt.files[0],
      }),
    });
    let retryPosts = 0;
    const retryMachine = await createDigestMachine({
      origin: "http://127.0.0.1:8788", stateRoot: join(directory, "new-listener"),
      registryPath: join(root, "config", "ledgers.json"), execution, date,
      timeoutMs: probes.task_profile.lifecycle_timeout_ms, maxResponseBytes: probes.max_request_body_bytes,
      context: createRootContext(), dispatch: async () => { retryPosts += 1; throw new Error("unexpected post"); },
    });
    const retryOperations = measureDigestOperations(retryMachine.context);
    retryOperations.markUnavailable("score-faithfulness-window");
    expect(await recordDigestOperationTotals(retryMachine, retryOperations, retainedRoot, true)).toEqual([{
      taskName: "score-faithfulness-window", receipt: operationReceipt, reused: true,
    }]);
    const untrustedOperations = measureDigestOperations(retryMachine.context);
    untrustedOperations.markUnavailable("score-faithfulness-window");
    const untrusted = await recordDigestOperationTotals(retryMachine, untrustedOperations, retainedRoot, false);
    expect(untrusted[0]?.error).toBeInstanceOf(Error);
    expect(untrusted[0]?.receipt).toBeUndefined();
    expect(retryPosts).toBe(0);
    const execution2 = { ...execution, attempt: 2 };
    const recorder2 = createTaskPerformanceHandler({
      maxRequestBodyBytes: probes.max_request_body_bytes,
      recording: { outputRoot: stateRoot, execution: execution2, settings, registryPath: join(root, "config", "ledgers.json") },
      report: () => {},
    });
    const disabledProbes = structuredClone(probes);
    disabledProbes.task_profile.enabled = false;
    const disabledHandler = createSampleHandler(disabledProbes, { platform: "linux", procRoot }, () => {},
      { writeEvent: () => {} }, { work: "digest-work", source: "not_prepared" });
    try {
      const machine2 = await createDigestMachine({
        origin: "http://127.0.0.1:8788", stateRoot, registryPath: join(root, "config", "ledgers.json"),
        execution: execution2, date, timeoutMs: probes.task_profile.lifecycle_timeout_ms,
        maxResponseBytes: probes.max_request_body_bytes, context: createRootContext(),
        dispatch: request => new URL(request.url).pathname === RECORD_TASK_PERFORMANCE_PATH
          ? recorder2.fetch(request) : disabledHandler(request),
      });
      const controller = new AbortController();
      const fallback = await beginDigestWork({
        machine: machine2, signal: controller.signal, target,
        inventory: { processes: [
          { role: "digest-worker", slot: 0, pin: target },
          { role: "machine-api", slot: 0, pin: null },
          { role: "command-supervisor", slot: 0, pin: null },
        ] },
      });
      controller.abort();
      const cancelled = await fallback.close("success", null);
      expect(cancelled.profileStatus).toBe("disabled");
      if (cancelled.receipt.status !== "written") throw new Error("Cancelled task must have a receipt");
      expect(cancelled.receipt.row).toMatchObject({
        outcome: "cancelled", completed_count: null, task_cgroup: null, process_measurements: null,
      });
    } finally {
      await disabledHandler.close();
      await recorder2.close();
    }
  } finally {
    await handler.close();
    await recorder.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

test.each([true, false])("Work closes its item probe once; memory enabled: %s", async memory => {
  const root = resolve(import.meta.dir, "../../..");
  const directory = join(process.cwd(), `.digest-item-performance-${randomUUID()}`);
  const procRoot = join(directory, "proc");
  const target = { pid: 342, start_ticks: "12" };
  const server = { pid: 567, start_ticks: "13" };
  const date = "2026-12-19";
  await Promise.all([target, server].map(async pin => {
    const processRoot = join(procRoot, String(pin.pid));
    await mkdir(processRoot, { recursive: true });
    const fields = Array.from({ length: 20 }, () => "0");
    fields[0] = "R"; fields[19] = pin.start_ticks;
    await writeFile(join(processRoot, "stat"), `${pin.pid} (digest test) ${fields.join(" ")}\n`);
    await writeFile(join(processRoot, "status"), "VmRSS: 256 kB\nRssAnon: 128 kB\nVmHWM: 512 kB\n");
  }));
  await writeFile(join(procRoot, "stat"), "cpu 10 0 0 20\n");
  await writeFile(join(procRoot, "meminfo"), "MemTotal: 16000 kB\nMemAvailable: 7000 kB\n");
  await writeFile(join(procRoot, "loadavg"), "0.5 0.5 0.5 1/5 567\n");
  const probes = await loadConfig(join(root, "config", "host-probes.json"));
  probes.task_profile = { ...probes.task_profile, enabled: true,
    memory_enabled: memory, machine_memory_enabled: memory };
  const parent = createRootContext();
  const operation = createChildContext(parent);
  const handle = randomUUID();
  let collector: ItemWindowCollector | undefined;
  const outcomes: unknown[] = [];
  try {
    const machine = await createDigestMachine({
      origin: "http://127.0.0.1:8788", stateRoot: join(directory, "state"),
      registryPath: join(root, "config", "ledgers.json"), context: parent, date,
      execution: { run_id: `${date}-14`, attempt: 1, pipeline_name: "digest", shard: 0,
        git_sha: "a".repeat(40), accounting_days: [date], runner_job: "work" },
      timeoutMs: probes.task_profile.lifecycle_timeout_ms, maxResponseBytes: probes.max_request_body_bytes,
      dispatch: async request => {
        // Replay the native HTTP envelope with actual collector output from the recorded proc frames.
        const path = new URL(request.url).pathname;
        const headers = { "Cache-Control": "no-store" };
        if (path === START_ITEM_WINDOW_PATH) {
          const opened = StartItemWindowSchema.parse(await request.json());
          expect(opened).toMatchObject({ target, server, waiting_heartbeat_seconds: 0,
            identity: { run_id: `${date}-14`, pipeline_name: "digest", task_name: "work-item" } });
          collector = new ItemWindowCollector(CollectorInputSchema.parse({
            operation, identity: opened.identity, target: opened.target, server: opened.server ?? null,
            config: probes.task_profile, worker_pid: target.pid,
            max_proc_bytes: probes.max_proc_bytes, context: { platform: "linux", procRoot },
            clock_ticks_per_second: { value: null, reason: "configured_off" }, expires_after_ms: null, item_poll_ms: 0,
          }));
          return Response.json({ ...operation, status: "started", handle, expires_at: `${date}T12:00:00Z`,
            version: ITEM_WINDOW_VERSION }, { headers });
        }
        expect(path).toBe(STOP_ITEM_WINDOW_PATH);
        const stop = StopTaskProfileSchema.parse(await request.json());
        expect(stop.handle).toBe(handle);
        outcomes.push(stop.outcome);
        if (collector === undefined) throw new Error("Item closed before the opening response");
        const profile = collector.close(stop.outcome, "explicit_stop");
        return Response.json({ status: "stopped", handle, end_reason: profile.end_reason, profile }, { headers });
      },
    });
    const warn: string[] = [];
    const open = observeDigestItemWindows({
      machine, target, server, waitingHeartbeatSeconds: 0, warn: value => warn.push(value),
    });
    const controller = new AbortController();
    const window = await open(controller.signal);
    if (window === undefined) throw new Error(`The item window did not open: ${warn.join("; ")}`);
    await writeFile(join(procRoot, "stat"), "cpu 30 0 0 100\n");
    if (!memory) controller.abort();
    const outcome = memory ? "success" : "cancelled";
    const cells = await window.close(outcome);
    expect(cells).toMatchObject({
      cpu_busy_pct: 20, load_1m: 0.5,
      llama_rss_bytes: memory ? 256 * 1024 : null, python_rss_bytes: memory ? 256 * 1024 : null,
      os_mem_available_bytes: memory ? 7000 * 1024 : null,
    });
    expect(await window.close("error")).toEqual(cells);
    expect(outcomes).toEqual([outcome]);
    expect(warn).toEqual([]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
