/** Can the native writer distinguish available task measurements from missing ones? */
import { expect, test } from "bun:test";
import { TASK_PERFORMANCE_VERSION, TaskPerformanceRowSchema } from "../src/index";

const terminal = {
  version: TASK_PERFORMANCE_VERSION, date: "2026-11-25",
  run_id: "2026-11-25-1", pipeline_name: "digest", task_name: "serve-summary", shard: 2,
  task_kind: "model-serving", outcome: "error", subject_id: "summary",
};

test("retains an observed zero without inventing its other serving total", () => {
  expect(TaskPerformanceRowSchema.parse({ ...terminal, "llamacpp:prompt_tokens_total": 0 })).toMatchObject({
    "llamacpp:prompt_tokens_total": 0,
    "llamacpp:prompt_seconds_total": null,
    elapsed_ms: null,
    host_unit_id: null,
  });
});

test("refuses nonfinite generation seconds before the record can be written", () => {
  for (const seconds of [Infinity, -Infinity, NaN]) {
    expect(TaskPerformanceRowSchema.safeParse({
      ...terminal, "llamacpp:tokens_predicted_total": 1, "llamacpp:tokens_predicted_seconds_total": seconds,
    }).success).toBe(false);
  }
});
