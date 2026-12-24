import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PipelineInputsSchema } from "../../../packages/common-contracts/src/schemas/pipeline-inputs.schema";
import { LLAMA_SERVING_CONTRACT_VERSION } from "../../../packages/common-contracts/src/schemas/llama-serving.schema";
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

test("the authored five-on-one-day records derive the expected movement", () => {
  const fixture = (name: string) => JSON.parse(readFileSync(
    resolve(import.meta.dir, "../../../tests/fixtures/settings-moved", name), "utf8"));
  const { days } = fixture("five-on-one-day.json") as { days: { date: string; records: { inputs: unknown }[] }[] };
  const recorded = Object.fromEntries(days.map(day => [day.date,
    day.records.filter(record => record.inputs !== null).map(record => PipelineInputsSchema.parse(record.inputs))]));
  expect(consoleBandSettingsMoved(recorded, "2026-09-14")).toEqual(fixture("five-on-one-day.expected.json"));
});

test("a new model revision alone is not a move; a changed companion file is", () => {
  const observed = (revision: string, companion: string | null) => PipelineInputsSchema.parse({
    ...input, model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: "models/example.json", model_id: "example",
      preset_sha256: "b".repeat(64), files: [
        { repo: "fixture/model", file: "model.gguf", revision, byte_count: 100,
          content_id: { kind: "sha256", digest: input.model_sha256 } },
        ...(companion === null ? [] : [{ repo: "fixture/model", file: "chat_template.jinja", revision,
          byte_count: 10, content_id: { kind: "git-blob", digest: companion } }]),
      ],
    },
  });
  const early = "a".repeat(40), late = "b".repeat(40), one = "c".repeat(40), two = "d".repeat(40);
  const runs = [input, observed(early, null), input, observed(early, one), observed(late, one),
    observed(late, two), observed(late, null), observed(late, two)];
  const recorded = Object.fromEntries(runs.map((run, index) => [`2026-01-0${index + 1}`, [run]]));
  expect(consoleBandSettingsMoved(recorded, "2026-01-01").changes)
    .toEqual([4, 6, 7, 8].map(day => ({ date: `2026-01-0${day}`, inputs: ["model_observation"] })));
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
