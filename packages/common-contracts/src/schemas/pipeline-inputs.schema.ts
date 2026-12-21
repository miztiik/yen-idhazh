/** What a work shard records about the inputs that can move its output. */
import { z } from "zod";
import { NonEmptySchema, PositiveCountSchema, Sha256Schema } from "./primitives";

const SamplingSchema = z.record(z.string(), z.string()).refine(
  value => Object.keys(value).length > 0,
  "sampling must contain at least one entry",
);
const RuntimeFlagsSchema = z.record(z.string(), z.string()).refine(
  value => Object.keys(value).length > 0,
  "runtime_flags must contain at least one entry",
);

const renamedFlags: Record<string, string> = {
  cache_type_k: "-ctk",
  cache_type_v: "-ctv",
  flash_attention: "-fa",
  n_parallel: "-np",
  n_threads_batch: "-tb",
  checkpoint_min_step: "-cms",
  ctx_checkpoints: "-ctxcp",
  cache_ram: "-cram",
  slot_prompt_similarity: "-sps",
};

const splitFlags: Record<string, [string, string]> = {
  cache_prompt: ["--cache-prompt", "--no-cache-prompt"],
  jinja: ["--jinja", "--no-jinja"],
  reasoning_preserve: ["--reasoning-preserve", "--no-reasoning-preserve"],
};

function splitJoined(value: string): Record<string, string> {
  const pairs: Record<string, string> = {};
  for (const term of value.split(";")) {
    const equals = term.indexOf("=");
    if (equals > 0) pairs[term.slice(0, equals)] = term.slice(equals + 1);
  }
  return pairs;
}

function migrateFlags(value: Record<string, string>): Record<string, string> {
  const migrated: Record<string, string> = {};
  for (const [name, rawValue] of Object.entries(value)) {
    if (Object.hasOwn(splitFlags, name)) {
      const [positive, negative] = splitFlags[name]!;
      const asked = rawValue.trim().toLowerCase() === "true";
      migrated[positive] = asked ? "set" : "runtime-default";
      migrated[negative] = asked ? "runtime-default" : "set";
    } else {
      migrated[renamedFlags[name] ?? name] = rawValue;
    }
  }
  return migrated;
}

function readPipelineInputs(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  const migrated: Record<string, unknown> = { ...record };
  if (typeof record.sampling === "string") migrated.sampling = splitJoined(record.sampling);
  if (typeof record.runtime_flags === "string") {
    migrated.runtime_flags = migrateFlags(splitJoined(record.runtime_flags));
  }
  return migrated;
}

export const PipelineInputsSchema = z.preprocess(
  readPipelineInputs,
  z.strictObject({
    model_sha256: Sha256Schema,
    quantisation: NonEmptySchema,
    runtime_build: NonEmptySchema,
    chat_template_sha256: Sha256Schema,
    prompt_sha256: Sha256Schema,
    turn_markers_sha256: Sha256Schema.nullable().default(null),
    output_schema_sha256: Sha256Schema,
    truncation_cap_tokens: PositiveCountSchema,
    sampling: SamplingSchema,
    runtime_flags: RuntimeFlagsSchema,
    n_ctx: PositiveCountSchema,
    n_batch: PositiveCountSchema,
    n_ubatch: PositiveCountSchema,
    n_threads: PositiveCountSchema,
    runner_class: NonEmptySchema,
    extractor_version: NonEmptySchema,
    sanitizer_version: NonEmptySchema,
  }),
);

export type PipelineInputs = z.infer<typeof PipelineInputsSchema>;
