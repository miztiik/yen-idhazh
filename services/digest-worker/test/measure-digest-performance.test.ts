/** Verify digest work timing and trace-linked service totals without a listener. */
import { describe, expect, test } from "bun:test";
import { createChildContext, createRootContext } from "@idhazh/common-contracts";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { measureDigestReadyWork } from "../src/measure-digest-ready-work";

describe("digest ready-work timing", () => {
  test("counts finalized attempts and leaves unavailable resources null", async () => {
    const controller = new AbortController();
    const measured = await measureDigestReadyWork({
      signal: controller.signal,
      execute: async finalized => { finalized(); finalized(); return "done"; },
    });
    expect(measured.result).toBe("done");
    expect(measured.failure).toBeUndefined();
    expect(measured.measurement).toMatchObject({
      outcome: "success", work_window: "ready-work", completed_count: 2,
      process_measurements: null, process_inventory_coverage: null, task_cgroup: null, host_unit_id: null,
    });
    expect(measured.measurement.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(measured.measurement.started_at).not.toBeNull();
    expect(measured.measurement.finished_at).not.toBeNull();
  });

  test("preserves failure and cancellation and never starts aborted work", async () => {
    const error = new Error("failed work");
    const failed = await measureDigestReadyWork({
      signal: new AbortController().signal,
      execute: async finalized => { finalized(); throw error; },
    });
    expect(failed.failure?.cause).toBe(error);
    expect(failed.measurement).toMatchObject({ outcome: "error", completed_count: 1 });
    const controller = new AbortController();
    const cancelled = await measureDigestReadyWork({
      signal: controller.signal, execute: async () => { controller.abort(); throw error; },
    });
    expect(cancelled.failure?.cause).toBe(error);
    expect(cancelled.measurement.outcome).toBe("cancelled");
    let started = false;
    await expect(measureDigestReadyWork({
      signal: controller.signal, execute: async () => { started = true; },
    })).rejects.toThrow();
    expect(started).toBe(false);
  });
});

describe("digest service totals", () => {
  test("sums repeated observed calls without wall-clock endpoints or invented model costs", async () => {
    const parent = createRootContext();
    const totals = measureDigestOperations(parent);
    const signal = new AbortController().signal;
    for (const outcome of ["success", "error"] as const) {
      await totals.observe("score-faithfulness-window", signal, async () => ({
        value: null, observation: { operation: createChildContext(parent), outcome },
      }));
    }
    const rows = totals.close();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      task_name: "score-faithfulness-window",
      measurement: { outcome: "error", started_at: null, finished_at: null },
    });
    expect(rows[0]?.measurement.elapsed_ms).toBeGreaterThanOrEqual(0);
    expect(rows[0]?.measurement).not.toHaveProperty("model_calls");
    expect(() => totals.close()).toThrow();
  });

  test("refuses foreign, duplicate, or missing operation evidence", async () => {
    const parent = createRootContext();
    const signal = new AbortController().signal;
    const foreign = measureDigestOperations(parent);
    await expect(foreign.observe("encode", signal, async () => ({
      value: 1, observation: { operation: createChildContext(createRootContext()), outcome: "success" },
    }))).rejects.toThrow();
    expect(() => foreign.close()).toThrow();

    const duplicate = measureDigestOperations(parent);
    const operation = createChildContext(parent);
    const run = async () => ({ value: 1, observation: { operation, outcome: "success" as const } });
    await duplicate.observe("encode", signal, run);
    await expect(duplicate.observe("encode", signal, run)).rejects.toThrow();
    expect(() => duplicate.close()).toThrow();

    const missing = measureDigestOperations(parent);
    await expect(missing.observe("encode", signal, async () => { throw new Error("lost reply"); }))
      .rejects.toThrow("lost reply");
    expect(() => missing.close()).toThrow();
  });

  test("an unstarted operation produces no task total", async () => {
    const controller = new AbortController();
    controller.abort();
    const totals = measureDigestOperations(createRootContext());
    await expect(totals.observe("encode", controller.signal, async () => {
      throw new Error("must not execute");
    })).rejects.toThrow();
    expect(totals.close()).toEqual([]);
  });
});
