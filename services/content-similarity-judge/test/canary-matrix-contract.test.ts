/** Does the study keep invalid, reversed and unproven answers separate? */
import { expect, test } from "bun:test";
import { HOST_HARDWARE_VERSION } from "@idhazh/common-contracts";
import { LLAMA_SERVING_CONTRACT_VERSION } from "@idhazh/common-contracts/schemas/llama-serving";
import type { MatrixArm, MatrixInput, MatrixResult } from "../src/declare-canary-matrix";
import { DEFAULT_CONFIG_DIR } from "../src/freeze-similarity-evaluation";
import { matrixReading } from "../src/measure-canary-matrix-cli";
import { admitMatrixResult, matrixInputDigest, matrixSchedule, readMatrixInput } from "../src/read-canary-matrix";
import { compareMatrixPrompts, rankMatrixModels, readMatrixEvidence, scoreMatrixArm } from "../src/score-canary-matrix";
import { withMatrixPromptEdit } from "../src/stage-canary-matrix-cli";

const digest = "a".repeat(64);
const wait = { request_sha256: digest, wall_ms: 20 };
const readInput = () => readMatrixInput(DEFAULT_CONFIG_DIR, "a".repeat(40));

function document(input: MatrixInput, model: MatrixInput["settings"]["models"][number],
  arm: MatrixArm = "p0", phase: "baseline" | "prompt" = "baseline", shard = 0): MatrixResult {
  const { reasoning, explanation } = input.settings;
  return admitMatrixResult(input, {
    version: input.version, phase, model: model.key, arm, shard, run_id: "1", attempt: 1, git_sha: input.git_sha,
    input_sha256: matrixInputDigest(input), model_observation: {
      version: LLAMA_SERVING_CONTRACT_VERSION, models_file: model.models_file, model_id: model.key,
      preset_sha256: digest, files: [{
        repo: "example/model", file: "weights.gguf", revision: "a".repeat(40),
        byte_count: 1, content_id: { kind: "sha256", digest },
      }],
    },
    runtime: { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: digest },
    host: { version: HOST_HARDWARE_VERSION, date: "2026-12-28", run_id: "2026-12-28-1",
      job: "baseline", pipeline_name: "test", task_name: "case-matrix", shard },
    runner_image: null, server: { "--ctx-size": 4096 }, context_tokens: 4096,
    reasoning, explanation, max_tokens: 1000, prompt_sha256: arm === "p0" ? digest : "b".repeat(64),
    grammar_sha256: digest, config_sha256: digest, proof: "proved",
    slots: matrixSchedule(input, phase, shard).map(({ one, order }) => ({
      case_id: one.id, order, reading: { state: "accepted", ...wait, finish: "stop",
        verdict: one.expected, reason: one.expected === "YES" ? null : "A review note.",
        prompt_tokens: null, completion_tokens: null, thought_tokens: null, thought_present: true },
    })),
  });
}

test("a missing or unproven order can be shown, but cannot rank a study", async () => {
  const input = await readInput();
  const rows = input.settings.models.map(model => document(input, model));
  const [first] = rows;
  expect(rankMatrixModels(input, rows).selected).not.toBeNull();
  expect(() => admitMatrixResult(input, { ...first, slots: first!.slots.slice(1) })).toThrow("order slots");
  expect(() => admitMatrixResult(input, { ...first, proof: "forced_close" })).toThrow("reasoning proof before reading");
  expect(() => readMatrixEvidence(input, [first, first])).toThrow("Duplicate comparison result");
  first!.slots[0]!.reading = { state: "not_started" };
  expect(rankMatrixModels(input, rows).selected).toBeNull();
  first!.slots[0]!.reading = { state: "timeout", ...wait };
  expect(rankMatrixModels(input, rows).scores[0]?.canaries.invalidKeys.size).toBe(1);
});

test("the production reader rejects a non-ASCII reason and keeps hidden text out of evidence", () => {
  const read = (content: string, finish_reason: string) => matrixReading({ choices: [{
    index: 0, message: { role: "assistant", content, reasoning_content: "private diagnostic text" }, finish_reason,
  }] }, { enabled: true, max_chars: 140 }, wait);
  expect(read('{"verdict":"NO","reason":"Different dates."}', "stop"))
    .toMatchObject({ state: "accepted", reason: "Different dates.", thought_present: true, thought_tokens: null });
  expect(read(JSON.stringify({ verdict: "NO", reason: "Different \u00e9vents." }), "stop"))
    .toMatchObject({ state: "invalid", refusal: "reason_characters" });
  const cut = read('{"verdict":"NO"', "length");
  expect(cut).toMatchObject({ state: "invalid", refusal: "finish" });
  expect(JSON.stringify(cut)).not.toContain("private diagnostic text");
});

test("a wording edit must repair its target without a new wrong merge", async () => {
  const input = await readInput();
  const model = input.settings.models[0];
  const rows = Array.from({ length: input.settings.prompt_shards }, (_, shard) =>
    [document(input, model, "p0", "prompt", shard), document(input, model, "p1", "prompt", shard)]).flat();
  const updateId = input.settings.update_check;
  for (const result of rows.filter(row => row.arm === "p0")) {
    for (const slot of result.slots.filter(slot => slot.case_id === updateId)) {
      if (slot.reading.state === "accepted") slot.reading = { ...slot.reading, verdict: "NO", reason: "Different numbers." };
    }
  }
  const compare = () => compareMatrixPrompts(input,
    scoreMatrixArm(input, rows, model.key, "prompt", "p0"), scoreMatrixArm(input, rows, model.key, "prompt", "p1"));
  expect(compare()).toMatchObject({ wins: true, fixed: [updateId] });
  const newMerge = rows.find(row => row.arm === "p1" && row.slots.some(slot => slot.case_id === input.settings.instruction_check))!
    .slots.find(slot => slot.case_id === input.settings.instruction_check)!;
  if (newMerge.reading.state !== "accepted") throw new Error("Missing test answer");
  newMerge.reading = { ...newMerge.reading, verdict: "YES", reason: null };
  expect(compare().wins).toBe(false);
  expect(compare().regressions).toContain("Instruction check did not pass");
});

test("each prompt edit adds only its own rule before the answer policy", async () => {
  const input = await readInput();
  const prompt = "Shared rules.\n\n[verdict-only]\nVerdict.\n[explanation]\nVisible reason.";
  expect(withMatrixPromptEdit(prompt, input, "p0")).toBe(prompt);
  expect(withMatrixPromptEdit(prompt, input, "p1")).toBe(prompt.replace("[verdict-only]", `${input.settings.prompt_edits.p1}\n\n[verdict-only]`));
  expect(withMatrixPromptEdit(prompt, input, "p2")).toBe(prompt.replace("[verdict-only]", `${input.settings.prompt_edits.p2}\n\n[verdict-only]`));
});
