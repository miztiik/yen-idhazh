import { expect, test } from "bun:test";
import { PipelineInputsSchema } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";
import { consoleBandCheckerMoved, consoleBandSettingsMoved } from "../src/console-band-movement";

const input = PipelineInputsSchema.parse({
  model_sha256: "a".repeat(64), quantisation: "q4", runtime_build: "r1",
  chat_template_sha256: "b".repeat(64), prompt_sha256: "c".repeat(64),
  output_schema_sha256: "d".repeat(64), truncation_cap_tokens: 100,
  sampling: { temperature: "0" }, runtime_flags: { "-t": "4" },
  n_ctx: 1024, n_batch: 32, n_ubatch: 16, n_threads: 4, runner_class: "cpu",
  extractor_version: "e1", sanitizer_version: "s1",
});

test("settings compare each field to its newest earlier nonempty recording", () => {
  const updated = { ...input, quantisation: "q8", sampling: { temperature: "1", new_key: "1" } };
  expect(consoleBandSettingsMoved({
    "2026-01-01": [input], "2026-01-02": [], "2026-01-03": [updated],
    "2026-01-04": [input, updated],
  }, "2026-01-03")).toEqual({
    compared_from: "2026-01-03",
    changes: [
      { date: "2026-01-03", inputs: ["quantisation", "sampling.temperature"] },
      { date: "2026-01-04", inputs: ["quantisation", "sampling.temperature"] },
    ],
  });
});

test("checker comparison separates scorer changes from auxiliary version changes", () => {
  expect(consoleBandCheckerMoved({
    "2026-01-01": ["judge;metrics-v1;bands=one"],
    "2026-01-02": ["judge;metrics-v2;bands=two"],
    "2026-01-03": ["other;metrics-v2"],
  }, "2026-01-01")).toEqual({
    compared_from: "2026-01-02",
    changes: [
      { date: "2026-01-02", score_moved: false },
      { date: "2026-01-03", score_moved: true },
    ],
  });
  expect(consoleBandCheckerMoved({}, "2026-01-01")).toEqual({ compared_from: null, changes: [] });
});
