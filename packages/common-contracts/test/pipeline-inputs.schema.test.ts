/** Do native PipelineInputs reads preserve what the worker records and old settings? */
import { expect, test } from "bun:test";
import { PipelineInputsSchema } from "../src/schemas/pipeline-inputs.schema";

function currentInputs() {
  return {
    model_sha256: "1".repeat(64),
    quantisation: "Q4_K_M",
    runtime_build: "llama.cpp build",
    chat_template_sha256: "2".repeat(64),
    prompt_sha256: "3".repeat(64),
    turn_markers_sha256: null,
    output_schema_sha256: "4".repeat(64),
    truncation_cap_tokens: 8192,
    sampling: { temperature: "0.0000", top_p: "1.0000" },
    runtime_flags: { "-ctk": "runtime-default", "-ctv": "f16" },
    n_ctx: 8192,
    n_batch: 512,
    n_ubatch: 512,
    n_threads: 4,
    runner_class: "ubuntu-latest",
    extractor_version: "extractor-v1",
    sanitizer_version: "sanitizer-v1",
  };
}

test("PipelineInputs retains the worker's current typed input manifest", () => {
  const parsed = PipelineInputsSchema.parse(currentInputs());
  expect(parsed).toEqual(currentInputs());
  expect(PipelineInputsSchema.parse(parsed)).toEqual(parsed);
});

test("PipelineInputs migrates the former joined settings and flag spellings", () => {
  const parsed = PipelineInputsSchema.parse({
    ...currentInputs(),
    sampling: "temperature=0.0000;top_p=1.0000",
    runtime_flags: "cache_type_k=f16;cache_prompt=true",
  });
  expect(parsed.sampling).toEqual({ temperature: "0.0000", top_p: "1.0000" });
  expect(parsed.runtime_flags).toEqual({
    "-ctk": "f16",
    "--cache-prompt": "set",
    "--no-cache-prompt": "runtime-default",
  });
});

test("PipelineInputs rejects invalid identity and producer-required bounds", () => {
  expect(PipelineInputsSchema.safeParse({
    ...currentInputs(),
    model_sha256: "not-a-digest",
  }).success).toBe(false);
  expect(PipelineInputsSchema.safeParse({
    ...currentInputs(),
    truncation_cap_tokens: 0,
  }).success).toBe(false);
});
