/** What do the small-model test settings and one shard's result hold? */
import { SlugSchema } from "@idhazh/common-contracts";
import { CompletionResponseSchema, ReadinessSchema } from "@idhazh/serve-litert/contracts";
import { z } from "zod";

export const TEST_VERSION = "2026-12-25";
export const TEST_CHANGELOG = [{
  version: "2026-12-25",
  change: "Number each published report and set how many days of them the site carries.",
  why: "A run replaced the last report, so no earlier result could be opened.",
}, {
  version: "2026-12-25",
  change: "Test median-length digest articles against the production answers instead of committed examples; time each reply; name models and bound the published excerpt; remove the engine benchmark.",
  why: "Fictional examples said nothing about real articles, nothing showed what production answered, and no run used the benchmark.",
}, {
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
  digest_articles: Positive.describe("How many median-length digest articles one run tests."),
  excerpt_chars: Positive.describe("How much of each article the published page shows; the run's download holds all of it."),
  model_names: z.record(z.string(), z.string().min(1)).describe("Model id to the name the report shows."),
  report_days: Positive.describe("How many days of numbered reports the site carries."),
  tasks: z.strictObject({ summarize: TaskSettingsSchema, stance: TaskSettingsSchema, tags: TaskSettingsSchema }),
  artifact_retention_days: z.int().min(1).max(90),
});
export type TestSettings = z.infer<typeof TestSettingsSchema>;

export const ReferenceAnswerSchema = z.strictObject({
  model_id: z.string().min(1),
  title: z.string(),
  summary: z.string(),
  stances: z.record(z.string(), z.string()).nullable(),
  tags: z.array(z.string()),
  prompt: z.string().describe("The request the production model received, with the article text removed."),
  summary_ms: z.number().nonnegative().nullable(),
  decode_tokens_per_s: z.number().nonnegative().nullable(),
  cpu_model: z.string().nullable(),
  peak_memory_bytes: z.number().nonnegative().nullable(),
});
export type ReferenceAnswer = z.infer<typeof ReferenceAnswerSchema>;

export const TestArticleSchema = z.strictObject({
  id: SlugSchema,
  source: z.enum(["digest", "operator"]),
  title: z.string().min(1),
  text: z.string().min(1),
  url: z.url({ protocol: /^https?$/u }).nullable(),
  publisher: z.string().nullable(),
  published_at: z.string().nullable(),
  length_line: z.string().nullable().describe("The production length instruction for this article's summary."),
  reference: ReferenceAnswerSchema.nullable(),
});
export type TestArticle = z.infer<typeof TestArticleSchema>;

export const ArticleSetSchema = z.strictObject({
  version: z.literal(TEST_VERSION),
  digest_run_id: z.string().nullable(),
  articles: z.array(TestArticleSchema).min(1),
});
export type ArticleSet = z.infer<typeof ArticleSetSchema>;

export const AnswerSchema = z.strictObject({
  article_id: SlugSchema,
  source: TestArticleSchema.shape.source,
  title: z.string(),
  input_chars: z.int().nonnegative(),
  reply: z.string().nullable(),
  answer: z.record(z.string(), z.unknown()).nullable().describe("The reply when it matched the task's schema."),
  wall_ms: z.number().nonnegative(),
  elapsed_ms: z.number().nonnegative().nullable().describe("The Task Performance reading of this reply."),
  finish_reason: z.enum(["stop", "length"]).nullable(),
  usage: CompletionResponseSchema.shape.usage.nullable(),
  timings: CompletionResponseSchema.shape.timings.nullable(),
  error: z.string().nullable(),
});
export type Answer = z.infer<typeof AnswerSchema>;

export const ModelResultSchema = z.strictObject({
  preset: z.string().min(1),
  readiness: ReadinessSchema.nullable(),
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
  system_prompt: z.string(),
  host: z.strictObject({
    cpu_model: z.string().nullable(),
    cpu_logical_processors: Positive.nullable(),
    machine_memory_total_mib: z.number().positive().nullable(),
    fingerprint: z.string().nullable(),
  }).nullable(),
  models: z.array(ModelResultSchema),
});
export type ShardResult = z.infer<typeof ShardResultSchema>;
