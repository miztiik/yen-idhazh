/** Does Publisher retain exact terminal observations without making them part of content delivery? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createChildContext, createRootContext } from "@idhazh/common-contracts";
import {
  createTaskPerformanceHandler,
  RECORD_TASK_PERFORMANCE_PATH,
  RecordTaskPerformanceRequestSchema,
  RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { collectPublisherPerformance } from "../src/collect-publisher-performance";
import { withPublisherPerformance } from "../src/record-publisher-performance";
import { retainTaskPerformance } from "../src/retain-publisher-performance";

test("recovery and initial assembly finish before delivery; a retry does not reopen assembly", async () => {
  const cancellation = new AbortController();
  const observed = collectPublisherPerformance(cancellation.signal);
  await observed.measure("restore-digest-inputs", async () => {});
  await observed.measure("assemble", async () => "first");
  const failure = new Error("delivery aborted");
  let rebuilt = false;
  await expect(observed.measure("publish-digest-day", async () => {
    await observed.measure("assemble", async () => { rebuilt = true; });
    cancellation.abort(failure);
    cancellation.signal.throwIfAborted();
  })).rejects.toBe(failure);

  expect(rebuilt).toBe(true);
  const measurements = observed.measurements();
  expect([...measurements.keys()]).toEqual(["restore-digest-inputs", "assemble", "publish-digest-day"]);
  const restore = measurements.get("restore-digest-inputs")!;
  const assembly = measurements.get("assemble")!;
  const delivery = measurements.get("publish-digest-day")!;
  expect(assembly.outcome).toBe("success");
  expect(delivery.outcome).toBe("cancelled");
  expect(restore.finished_at! <= assembly.started_at!).toBe(true);
  expect(assembly.finished_at! <= delivery.started_at!).toBe(true);
});

test("owned repeated calls contribute one total without making up a wall-clock range", () => {
  const context = createRootContext();
  const observed = collectPublisherPerformance(new AbortController().signal);
  const first = { operation: createChildContext(context), elapsed_ms: 12, outcome: "success" } as const;
  observed.observe("assemble-story-day", first);
  observed.observe("assemble-story-day", first);
  observed.observe("assemble-story-day", { operation: createChildContext(context), elapsed_ms: 3, outcome: "error" });
  observed.observe("select-top-stories", { operation: createChildContext(first.operation), elapsed_ms: 2, outcome: "success" });
  expect([...observed.measurements()]).toEqual([
    ["assemble-story-day", { started_at: null, finished_at: null, elapsed_ms: 15, outcome: "error" }],
    ["select-top-stories", { started_at: null, finished_at: null, elapsed_ms: 2, outcome: "success" }],
  ]);
});

test("the original Parquet and response are retained; a different terminal observation is refused", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "publisher-performance-"));
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const registryPath = join(root, "config", "ledgers.json");
  const sourceRoot = join(temporary, "recording");
  const evidenceRoot = join(temporary, "evidence");
  const date = "2026-12-19";
  const writer = {
    run_id: `${date}-19`, attempt: 2, pipeline_name: "digest", task_name: "publish-digest-day",
    shard: 0, git_sha: "a".repeat(40),
  };
  const request = RecordTaskPerformanceRequestSchema.parse({
    date, writer, measurement: { task_kind: "workflow-task", outcome: "error", elapsed_ms: 28 },
  });
  const { task_name: _, ...execution } = writer;
  const app = createTaskPerformanceHandler({
    maxRequestBodyBytes: 4096,
    recording: {
      outputRoot: sourceRoot, registryPath, execution: { ...execution, accounting_days: [date] },
      settings: await loadTaskPerformanceSettings(join(root, "config", "idhazh.json")),
    },
    report() {},
  });
  try {
    const reply = await app.fetch(new Request(`http://localhost${RECORD_TASK_PERFORMANCE_PATH}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
    }));
    expect(reply.status).toBe(200);
    const response = RecordTaskPerformanceResponseSchema.parse(await reply.json());
    if (response.status !== "written") throw new Error("Expected the real recorder to write a file");
    const path = response.files[0].path;
    const input = { sourceRoot, evidenceRoot, registryPath, request, response };
    const retained = await retainTaskPerformance(input);
    expect(retained).toMatchObject({ source_path: path, target_path: `state/${path}` });
    expect(await readFile(join(evidenceRoot, path))).toEqual(await readFile(join(sourceRoot, path)));
    expect(await Bun.file(join(evidenceRoot, "publish-digest-day.json")).json()).toEqual(response);
    await expect(retainTaskPerformance({
      ...input, request: { ...request, measurement: { ...request.measurement, elapsed_ms: 27 } },
    })).rejects.toThrow("does not match");
    await writeFile(join(sourceRoot, path), "not a verified file");
    await expect(retainTaskPerformance(input)).rejects.toThrow();
  } finally {
    await app.close();
    await rm(temporary, { recursive: true, force: true });
  }
});

test("a recorder that cannot start does not retry work or replace the content error", async () => {
  const root = await mkdtemp(join(tmpdir(), "publisher-no-machine-"));
  const error = new Error("content failure");
  let calls = 0;
  try {
    await expect(withPublisherPerformance({
      root, directory: "backend/var/test-publisher", revision: "a".repeat(40), job: "assemble",
      run: { run_id: "21", attempt: 1, started_at: "2026-12-19T08:00:00Z", context: createRootContext() },
      signal: new AbortController().signal, allowWrites: false,
    }, async () => {
      calls++;
      throw error;
    })).rejects.toBe(error);
    expect(calls).toBe(1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a deadline after confirmation does not replace a known content result", async () => {
  const root = await mkdtemp(join(tmpdir(), "publisher-result-before-deadline-"));
  const deadline = new AbortController();
  try {
    const result = await withPublisherPerformance({
      root, directory: "backend/var/test-publisher", revision: "a".repeat(40), job: "assemble",
      run: { run_id: "21", attempt: 1, started_at: "2026-12-19T08:00:00Z", context: createRootContext() },
      signal: deadline.signal, allowWrites: true,
    }, async performance => {
      const confirmed = await performance.measure("publish-digest-day", async () => "landed");
      deadline.abort(new DOMException("Command deadline reached", "TimeoutError"));
      return confirmed;
    });
    expect(result).toBe("landed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
