/** What makes the runs recorded for a published day internally consistent? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, DateStampSchema, FiniteSchema, NonEmptySchema,
  PositiveCountSchema, RelPathSchema, RunIdSchema, SchemaVersionSchema, Sha256Schema,
  SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { PipelineInputsSchema } from "./pipeline-inputs.schema";
import { EvaluationCompanionFileSchema, EvaluationModelRefSchema } from "./similarity-judge-evaluation.schema";
import { LlamaCompanionSourceSchema, ObservedModelFileSchema } from "./llama-serving.schema";
import { ChartEvidenceSchema } from "./visual-decision.schema";

export const RUN_MANIFEST_VERSION = "2026-12-23";
export const RUN_VERTICAL_RECOUNT_VERSION = "2026-11-15";
export const RUN_VERTICAL_COUNT_OVERFLOW = "a vertical cannot publish more items than it planned";

const DigestObservedCompanionSchema = ObservedModelFileSchema.extend({
  flag: LlamaCompanionSourceSchema.shape.flag.default(null),
});

export const DigestRunModelRefSchema = EvaluationModelRefSchema.extend({
  companion_files: z.array(z.union([DigestObservedCompanionSchema, EvaluationCompanionFileSchema])).default([]),
});

export const ModelUseSchema = z.strictObject({
  role: z.enum(["summarize", "route"]),
  model_ref: DigestRunModelRefSchema,
});

export const VerticalCountSchema = z.strictObject({
  id: SlugSchema,
  planned: CountSchema,
  published: CountSchema,
  below_feed_floor: z.boolean().default(false),
  eligible_feeds: CountSchema.nullable().default(null),
  feed_floor: CountSchema.nullable().default(null),
}).superRefine((value, ctx) => {
  if (value.published > value.planned) reject(ctx, RUN_VERTICAL_COUNT_OVERFLOW);
});

export const ConfigDigestSchema = z.strictObject({
  path: RelPathSchema,
  sha256: Sha256Schema,
});

function readRunRecord(value: unknown): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return value;
  const record = { ...value as Record<string, unknown> };
  delete record.pipeline_fingerprints;
  delete record.determinism_violations;
  for (const [name, alias] of [["items_decided", "items_routed"], ["decision_ms", "route_ms"]] as const) {
    if (Object.hasOwn(record, name) && !Object.hasOwn(record, alias)) {
      record[alias] = record[name];
      delete record[name];
    }
  }
  return record;
}

export const RunRecordSchema = z.preprocess(readRunRecord, z.strictObject({
  run_id: RunIdSchema,
  n: PositiveCountSchema,
  started_at: TimestampSchema,
  completed_at: TimestampSchema.nullable().default(null),
  status: z.enum(["completed", "partial", "failed"]),
  commit_sha: CommitShaSchema,
  runner: NonEmptySchema,
  source_list_stale: z.boolean().default(false),
  models: z.array(ModelUseSchema).default([]),
  shards: PositiveCountSchema.nullable().default(null),
  items_planned: CountSchema,
  items_succeeded: CountSchema,
  items_failed: CountSchema,
  items_skipped: CountSchema.default(0),
  items_routed: CountSchema.default(0),
  items_prefiltered: CountSchema.default(0),
  route_ms: CountSchema.nullable().default(null),
  charts_drafted: CountSchema.default(0),
  verticals: z.array(VerticalCountSchema).default([]),
  chart_evidence: ChartEvidenceSchema.nullable().default(null),
  inputs: PipelineInputsSchema.nullable().default(null),
  site_bytes: CountSchema,
  site_files: CountSchema,
  evaluation_enabled: z.boolean().nullable().default(null),
  evaluation_sample_rate: FiniteSchema.gt(0).max(1).nullable().default(null),
  evaluation_sampled: z.boolean().nullable().default(null),
  scorer_version: NonEmptySchema.nullable().default(null),
  rank_version: NonEmptySchema.nullable().default(null),
  config_digests: z.array(ConfigDigestSchema).default([]),
  same_story_floor_applied: FiniteSchema.min(0).max(1).nullable().default(null),
  note: z.string().nullable().default(null),
}).superRefine((run, ctx) => {
  if (run.items_succeeded + run.items_failed + run.items_skipped !== run.items_planned) {
    reject(ctx, "succeeded + failed + skipped must equal planned");
  }
  if (run.status === "completed" && run.completed_at === null) {
    reject(ctx, "a completed run records when it completed", ["completed_at"]);
  }
}));

export const RunManifestSchema = z.strictObject({
  version: SchemaVersionSchema.default(RUN_MANIFEST_VERSION),
  date: DateStampSchema,
  runs: z.array(RunRecordSchema).min(1),
}).superRefine((manifest, ctx) => {
  const ids = new Set<string>();
  const ordinals = new Set<number>();
  for (const [index, run] of manifest.runs.entries()) {
    if (!run.run_id.startsWith(`${manifest.date}-`)) {
      reject(ctx, "run_id must be addressed by this date", ["runs", index, "run_id"]);
    }
    if (ids.has(run.run_id)) reject(ctx, "two runs of a day cannot share a run_id", ["runs", index, "run_id"]);
    if (ordinals.has(run.n)) reject(ctx, "two runs cannot share an ordinal", ["runs", index, "n"]);
    ids.add(run.run_id);
    ordinals.add(run.n);
  }
}).meta({
  version: RUN_MANIFEST_VERSION,
  changelog: [
    { version: RUN_MANIFEST_VERSION, change: "Preserve Work's verified model files and their tagged companion identities.", why: "A preset selects sources, not the bytes a run served." },
    { version: RUN_VERTICAL_RECOUNT_VERSION, change: "Remove run determinism_violations.", why: "Historical counts are discarded without changing run provenance." },
    { version: "2026-10-12", change: "shards holds the count the plan decided and the matrix dispatched.", why: "A recount at assembly missed an operator's dispatch count." },
    { version: "2026-10-10", change: "Added chart_evidence totals for published numeric figures.", why: "Weighted rates need exact totals and must preserve historical unknown evidence." },
    { version: "2026-09-20", change: "Earlier changes are in this file's git history.", why: "A changelog says what moved lately; git is the archive." },
  ],
  readCompatibility: "Keep legacy pinned model references and the absence of an observation. Discard retired run fields; recount legacy vertical publications from the matching day only for manifests older than 2026-11-15.",
});

export type RunRecord = z.infer<typeof RunRecordSchema>;
export type RunManifest = z.infer<typeof RunManifestSchema>;
