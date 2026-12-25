/** What do the small-model test settings and one shard's result hold? */
import { SlugSchema } from "@idhazh/common-contracts";
import { CompletionResponseSchema, ReadinessSchema } from "@idhazh/serve-small-model/contracts";
import { EngineSpeedSchema } from "@idhazh/serve-small-model/engine-speed";
import { z } from "zod";

export const TEST_VERSION = "2026-12-24";
export const TEST_CHANGELOG = [{
  version: "2026-12-24",
  change: "Add the small-model test settings and shard results.",
  why: "Compare small models on summaries, stances and tags on hosted runners.",
}] as const;
export const TASKS = ["summarize", "stance", "tags"] as const;
export const TaskNameSchema = z.enum(TASKS);
export type TaskName = z.infer<typeof TaskNameSchema>;

const Positive = z.int().positive();

const TaskSettingsSchema = z.strictObject({
  prompt_file: z.string().regex(/^prompts\/(?:[\w-]+\/)?[\w-]+\.txt$/),
  max_tokens: Positive,
  temperature: z.number().nonnegative().optional(),
  top_p: z.number().min(0).max(1).optional(),
  top_k: Positive.optional(),
  seed: z.int().optional(),
});
export type TaskSettings = z.infer<typeof TaskSettingsSchema>;

export const TestSettingsSchema = z.strictObject({
  version: z.literal(TEST_VERSION),
  presets: z.array(z.string().min(1)).min(1),
  input_max_chars: Positive,
  tasks: z.strictObject({ summarize: TaskSettingsSchema, stance: TaskSettingsSchema, tags: TaskSettingsSchema }),
  engine_benchmark: z.strictObject({ prefill_tokens: Positive, decode_tokens: Positive }).nullable(),
  examples: z.array(z.strictObject({ id: SlugSchema, title: z.string().min(1), text: z.string().min(1) })).min(1),
  artifact_retention_days: z.int().min(1).max(90),
});
export type TestSettings = z.infer<typeof TestSettingsSchema>;

export const AnswerSchema = z.strictObject({
  article_id: SlugSchema,
  source: z.enum(["example", "operator"]),
  title: z.string(),
  input_chars: z.int().nonnegative(),
  reply: z.string().nullable(),
  answer: z.record(z.string(), z.unknown()).nullable().describe("The reply when it matched the task's schema."),
  wall_ms: z.number().nonnegative(),
  finish_reason: z.enum(["stop", "length"]).nullable(),
  usage: CompletionResponseSchema.shape.usage.nullable(),
  timings: CompletionResponseSchema.shape.timings.nullable(),
  error: z.string().nullable(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const ModelResultSchema = z.strictObject({
  preset: z.string().min(1),
  readiness: ReadinessSchema.nullable(),
  engine_speed: EngineSpeedSchema.nullable(),
  peak_memory_bytes: Positive.nullable(),
  error: z.string().nullable(),
  answers: z.array(AnswerSchema),
});
export type ModelResult = z.infer<typeof ModelResultSchema>;

export const ShardResultSchema = z.strictObject({
  version: z.literal(TEST_VERSION),
  task: TaskNameSchema,
  run_id: z.string().min(1),
  attempt: Positive,
  git_sha: z.string().min(1),
  measured_at: z.iso.datetime(),
  host: z.strictObject({
    cpu_model: z.string().nullable(),
    cpu_logical_processors: Positive.nullable(),
    machine_memory_total_mib: z.number().positive().nullable(),
    fingerprint: z.string().nullable(),
  }).nullable(),
  models: z.array(ModelResultSchema),
});
export type ShardResult = z.infer<typeof ShardResultSchema>;
