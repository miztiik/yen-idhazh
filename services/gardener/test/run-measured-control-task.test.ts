/** Does a measured control task run exactly once however measuring goes, answer as the unmeasured task would, and say what failed in closed words? */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { nameControlOpening, nameControlTask } from "../src/name-control-evidence";
import type { ControlJob, ControlOperation } from "../src/name-control-evidence";
import { loadControlRegistry, readControlReceipt } from "../src/read-control-evidence";
import { CONTROL_BUNDLE_FOLDER, MACHINE_STATE_FOLDER, runMeasuredControlTask } from "../src/run-measured-control-task";
import { readPlanBundle } from "./build-control-evidence";
import { buildMeasuredRoot, buildPlanStartup, removeCheckoutRoots, REVISION } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

// A day that is not the day the test runs: the evidence is dated by the control run id, never by the clock.
const CONTROL_ID = "2026-11-30-17";
const startup = buildPlanStartup({ control: { run_id: CONTROL_ID } });
const BUNDLE = `${startup.directory}/${CONTROL_BUNDLE_FOLDER}`;
const exists = (path: string) => stat(path).then(() => true, () => false);

type Outcome = { value: unknown } | { error: unknown };

// The one piece of work a measured call is told to run. The plan's is the default; the history runner's two
// operations each work in their own role's folder and keep their evidence in one shared bundle.
type Task = { job: ControlJob; operation: ControlOperation; directory: string; bundleRoot?: string; linkKeptOpening?: boolean };
const PLAN_TASK: Task = { job: "plan", operation: "plan", directory: startup.directory };
const HISTORY = "backend/var/gardener/history";
const historyBundle = (root: string) => join(root, HISTORY, "control");
const historyTask = (root: string, operation: "check-history-eligibility" | "corpus-squash"): Task => ({
  job: "history", operation, directory: `${HISTORY}/${operation === "corpus-squash" ? "rewrite" : "check"}`, bundleRoot: historyBundle(root),
  ...(operation === "corpus-squash" ? { linkKeptOpening: true } : {}),
});

/**
 * The glue over a counting piece of work, with what the process writes through `console.error` collected. The work is
 * the one real input a caller supplies; everything it runs under, the machine listener included, is the real one.
 */
async function measure(root: string, options: { work?: () => Promise<unknown>; signal?: AbortSignal; load?: () => Promise<never>; task?: Task } = {}) {
  let calls = 0;
  const work = options.work ?? (async () => ({ planned: true }));
  const { directory, ...task } = options.task ?? PLAN_TASK;
  const lines: string[] = [];
  const original = console.error;
  console.error = (...parts: unknown[]) => { lines.push(parts.map(String).join(" ")); };
  let outcome: Outcome;
  try {
    outcome = { value: await runMeasuredControlTask({
      root, startup: { directory, revision: REVISION, run: { ...startup.run, context: createRootContext() } },
      control: { run_id: CONTROL_ID }, ...task, signal: options.signal ?? new AbortController().signal,
      work: async () => { calls += 1; return work(); },
      ...(options.load === undefined ? {} : { load: options.load }),
    }) };
  } catch (error) {
    outcome = { error };
  } finally {
    console.error = original;
  }
  // Only the closed codes the Gardener writes: the machine recorder's own lines are not diagnostics of this service.
  const codes = lines.flatMap(line => {
    try { const { code } = JSON.parse(line) as { code?: unknown }; return typeof code === "string" ? [code] : []; } catch { return []; }
  });
  return { outcome, calls, codes, lines };
}

// The history runner's opening and its two readings, as the shared bundle's receipts admit them.
async function readHistoryBundle(root: string) {
  const bundle = historyBundle(root);
  const registry = await loadControlRegistry(join(root, "config"));
  const opening = nameControlOpening("history", { run_id: CONTROL_ID, attempt: startup.run.attempt, revision: REVISION });
  const kept = await readControlReceipt({ root: bundle, file: opening, registry });
  const reading = (operation: ControlOperation) =>
    readControlReceipt({ root: bundle, file: nameControlTask(opening, operation), registry, hostUnit: kept?.envelope.unit_id ?? null });
  return { opening: kept, check: await reading("check-history-eligibility"), squash: await reading("corpus-squash") };
}

describe("a plan measured under the machine listener", () => {
  test("runs once, answers as the unmeasured plan does, and keeps its opening and its own reading, linked, in a bundle the verifier admits", async () => {
    const root = await buildMeasuredRoot();

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual([]);
    const kept = await readPlanBundle(root, BUNDLE, CONTROL_ID);
    expect(kept.task?.row).toMatchObject({ outcome: "success", host_unit_id: kept.opening?.envelope.unit_id });
  }, 120_000);

  test("whose work throws comes back as that very error, once, and is recorded as the task's error", async () => {
    const root = await buildMeasuredRoot();
    const refusal = new RangeError("the work refused");

    const { outcome, calls, codes } = await measure(root, { work: () => Promise.reject(refusal) });

    expect(outcome).toEqual({ error: refusal });
    expect("error" in outcome && outcome.error).toBe(refusal);
    expect(calls).toBe(1);
    expect(codes).toEqual([]);
    expect((await readPlanBundle(root, BUNDLE, CONTROL_ID)).task?.row).toMatchObject({ outcome: "error" });
  }, 120_000);

  test("with the opening fingerprint switched off keeps the reading alone, unlinked, and says nothing", async () => {
    const root = await buildMeasuredRoot({ fingerprint: false });

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual([]);
    const kept = await readPlanBundle(root, BUNDLE, CONTROL_ID);
    expect(kept.opening).toBeUndefined();
    expect(kept.task?.row).toMatchObject({ outcome: "success", host_unit_id: null });
  }, 120_000);

  test("whose request was aborted before it began is still answered once, and its reading is recorded as cancelled", async () => {
    const root = await buildMeasuredRoot();
    const stopped = new AbortController();
    stopped.abort();

    const { outcome, calls } = await measure(root, { signal: stopped.signal });

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect((await readPlanBundle(root, BUNDLE, CONTROL_ID)).task?.row).toMatchObject({ outcome: "cancelled" });
  }, 120_000);
});

describe("a plan whose measuring fails is the same plan, run once, with a closed warning", () => {
  test("when the machine packages cannot load: no listener is started and nothing is kept", async () => {
    const root = await buildMeasuredRoot();

    const { outcome, calls, codes } = await measure(root, { load: () => Promise.reject(new Error("not installed")) });

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    expect(await exists(join(root, startup.directory, MACHINE_STATE_FOLDER))).toBe(false);
    expect(await exists(join(root, BUNDLE))).toBe(false);
  });

  test("when the machine listener cannot start: the work runs unmeasured", async () => {
    const root = await buildMeasuredRoot();
    await rm(join(root, "config", "host-probes.json"));

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    expect(await exists(join(root, BUNDLE))).toBe(false);
  }, 120_000);

  test("when the reading cannot be recorded after the work ran: the work's own answer stands, the work is not run again, and the opening it filed is kept alone", async () => {
    const root = await buildMeasuredRoot();
    // A file where the task reading's folder must go: the opening is written, and the reading cannot be.
    const raw = join(root, startup.directory, MACHINE_STATE_FOLDER, "raw");
    await mkdir(raw, { recursive: true });
    await writeFile(join(raw, "task-performance"), "not a folder");

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    // The opening was filed before the recording failed, so the bundle holds it and the verifier admits it, with no reading.
    const kept = await readPlanBundle(root, BUNDLE, CONTROL_ID);
    expect(kept.opening).toBeDefined();
    expect(kept.task).toBeUndefined();
  }, 120_000);

  test("when the bundle cannot be made: the answer stands and the machine's own files stay where they were written", async () => {
    const root = await buildMeasuredRoot();
    await mkdir(join(root, startup.directory), { recursive: true });
    // A file where the bundle folder must go: nothing can be kept in it.
    await writeFile(join(root, BUNDLE), "not a folder");

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_RETAIN_FAILED"]);
    expect(await exists(join(root, startup.directory, MACHINE_STATE_FOLDER))).toBe(true);
  }, 120_000);

  test("when the opening fingerprint fails: the reading is kept unlinked and the warning is one code, not the machine's text", async () => {
    const root = await buildMeasuredRoot({ fingerprintInputBytes: 1 });

    const { outcome, calls, codes, lines } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_FINGERPRINT_FAILED"]);
    // The recorder's own free-text line is still written to the child's stderr, where the owner reads it as invalid.
    expect(lines.some(line => line.includes("machine_telemetry_host_fingerprint_failed"))).toBe(true);
    const kept = await readPlanBundle(root, BUNDLE, CONTROL_ID);
    expect(kept.task?.row).toMatchObject({ outcome: "success", host_unit_id: null });
  }, 120_000);

  test.skipIf(process.platform !== "linux")("when the process cannot be profiled: the reading is kept without CPU or memory and the warning is one code", async () => {
    const root = await buildMeasuredRoot({ probeInputBytes: 1 });

    const { outcome, calls, codes } = await measure(root);

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_PROFILE_FAILED"]);
    expect((await readPlanBundle(root, BUNDLE, CONTROL_ID)).task?.row).toMatchObject({
      outcome: "success", machine_memory_total_kib: null, worker_rss_peak_kib: null,
    });
  }, 120_000);
});

describe("the history runner's two operations share one opening", () => {
  test("the first captures it, the second links its reading to the kept one, and the shared bundle holds one opening and two linked readings", async () => {
    const root = await buildMeasuredRoot();
    const checked = await measure(root, { task: historyTask(root, "check-history-eligibility") });
    const opened = (await readHistoryBundle(root)).opening;

    const squashed = await measure(root, { task: historyTask(root, "corpus-squash") });

    expect([checked.codes, squashed.codes]).toEqual([[], []]);
    expect(squashed.outcome).toEqual({ value: { planned: true } });
    const { opening, check, squash } = await readHistoryBundle(root);
    // The second operation kept the first one's opening: it filed none of its own.
    expect(opened).toBeDefined();
    expect(opening?.path).toBe(opened?.path);
    for (const reading of [check, squash]) expect(reading?.row).toMatchObject({ outcome: "success", host_unit_id: opening?.envelope.unit_id });
  }, 120_000);

  test("an opening the bundle cannot vouch for leaves the second operation unmeasured: the same answer, one closed warning, no reading", async () => {
    const root = await buildMeasuredRoot();
    await measure(root, { task: historyTask(root, "check-history-eligibility") });
    const { opening } = await readHistoryBundle(root);
    if (opening === undefined) throw new Error("The first operation must keep an opening");
    await writeFile(join(historyBundle(root), opening.path), "tampered");

    const { outcome, calls, codes } = await measure(root, { task: historyTask(root, "corpus-squash") });

    expect(outcome).toEqual({ value: { planned: true } });
    expect(calls).toBe(1);
    expect(codes).toEqual(["GARDENER_CONTROL_MEASURE_FAILED"]);
    const named = nameControlTask(nameControlOpening("history", { run_id: CONTROL_ID, attempt: startup.run.attempt, revision: REVISION }), "corpus-squash");
    expect(await exists(join(historyBundle(root), named.receipt))).toBe(false);
  }, 120_000);

  test("with no opening kept, the second operation is measured unlinked", async () => {
    const root = await buildMeasuredRoot();

    const { codes } = await measure(root, { task: historyTask(root, "corpus-squash") });

    expect(codes).toEqual([]);
    const { opening, squash } = await readHistoryBundle(root);
    expect(opening).toBeUndefined();
    expect(squash?.row).toMatchObject({ outcome: "success", host_unit_id: null });
  }, 120_000);
});
