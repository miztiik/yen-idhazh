/** Which work and model may an owned Council judge process use? */
import { z } from "zod";
import { CommitShaSchema, RelPathSchema, RunIdSchema, Sha256Schema, SlugSchema, TimestampSchema } from "./primitives";
import { LedgerNameSchema } from "./envelope.schema";
import { LlamaModelsFileSchema, ModelObservationSchema } from "./llama-serving.schema";

export const COUNCIL_FILE_VERSION = "2026-11-05";
export const COUNCIL_RUN_RECORD_VERSION = "2026-12-15";
export const COUNCIL_SELECTION_VERSION = "2026-11-30";
export const COUNCIL_OBSERVED_SELECTION_VERSION = "2026-12-22";
export const CouncilDateSchema = z.iso.date().refine(day => !day.startsWith("0000-"));

export const CouncilInvocationSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: z.int().positive(),
  git_sha: CommitShaSchema,
});
export const CouncilCellSchema = CouncilInvocationSchema.extend({
  judge_id: SlugSchema,
  date: CouncilDateSchema,
  shard: z.int().nonnegative(),
  shards: z.int().positive(),
});
export type CouncilCell = z.infer<typeof CouncilCellSchema>;

export const CouncilMatrixCellSchema = z.strictObject({
  tenant: CouncilCellSchema.shape.judge_id,
  date: CouncilCellSchema.shape.date,
  shard: CouncilCellSchema.shape.shard,
  shards: CouncilCellSchema.shape.shards,
  runs_model: z.boolean(),
}).refine(cell => cell.shard < cell.shards);

export const PreparedCellIdentitySchema = CouncilCellSchema.extend({
  preparation_sha256: Sha256Schema,
}).refine(cell => cell.shard < cell.shards);

export const FileBytesSchema = z.strictObject({
  size_bytes: z.int().nonnegative(),
  sha256: Sha256Schema,
});
export const ArtifactFileSchema = z.strictObject({ path: RelPathSchema, ...FileBytesSchema.shape });
const unique = <T>(items: readonly T[]) => new Set(items).size === items.length;
const distinctFiles = (files: Array<{path: string}>) => unique(files.map(file => file.path));
const ErrorNameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128);
const CodePlaceSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*:[0-9]+$/).max(256);
export const CouncilPreparationReceiptSchema = CouncilInvocationSchema.extend({
  version: z.literal(COUNCIL_FILE_VERSION),
  judge_id: SlugSchema,
  date: CouncilDateSchema,
  state: z.enum(["ready", "no_work", "failed"]),
  shards: z.int().nonnegative(),
  files: z.array(ArtifactFileSchema),
  error: ErrorNameSchema.nullish(),
  where: CodePlaceSchema.nullish(),
}).refine(receipt => distinctFiles(receipt.files) && (
  receipt.state === "ready" ? receipt.shards > 0 && receipt.files.length > 0 && receipt.error == null && receipt.where == null
    : receipt.shards === 0 && (receipt.state === "failed" ? receipt.files.length === 0 && receipt.error != null
      : receipt.error == null && receipt.where == null)
));
export type CouncilPreparationReceipt = z.infer<typeof CouncilPreparationReceiptSchema>;

export const CouncilReadyReceiptSchema = CouncilInvocationSchema.extend({
  version: z.literal(COUNCIL_FILE_VERSION),
  judge_id: SlugSchema,
  date: CouncilDateSchema,
  state: z.literal("ready"),
  shards: z.int().positive(),
  files: z.array(ArtifactFileSchema).min(1),
  error: z.null().optional(),
  where: z.null().optional(),
});

export const CouncilShardFilesSchema = CouncilCellSchema.extend({
  version: z.literal(COUNCIL_FILE_VERSION),
  files: z.array(ArtifactFileSchema),
}).refine(document => document.shard < document.shards && distinctFiles(document.files));

export const SelectedModelSchema = z.strictObject({
  models_file: LlamaModelsFileSchema,
  preset_sha256: Sha256Schema,
  model_id: SlugSchema,
  weights_sha256: Sha256Schema,
  server_overrides: z.record(z.string(), z.int()).default({}),
});

export const CouncilJudgeStatusSchema = z.enum(["active", "paused", "retired"]);
const CouncilJudgeSelection = z.strictObject({
  tenant: SlugSchema,
  status: CouncilJudgeStatusSchema.exclude(["retired"]),
  dates: z.array(CouncilDateSchema).refine(unique),
  shards: z.int().positive(),
});
export const CouncilSelectedJudgeSchema = CouncilJudgeSelection.extend({
  model: SelectedModelSchema.nullable().default(null),
});
const ObservedSelectedModel = SelectedModelSchema.omit({ weights_sha256: true }).extend({
  model_observation: ModelObservationSchema.nullable(),
}).refine(({ model_observation: observation, ...model }) => observation === null
  || observation.model_id === model.model_id && observation.models_file === model.models_file
  && observation.preset_sha256 === model.preset_sha256, "The observation must describe the selected model preset");
const ObservedCouncilSelectedJudge = CouncilJudgeSelection.extend({ model: ObservedSelectedModel.nullable() });
const CouncilSelectionFields = CouncilInvocationSchema.extend({
  mode: z.enum(["manual", "scheduled"]),
  anchor_date: CouncilDateSchema,
  window: z.array(CouncilDateSchema).refine(unique),
});
const LegacyCouncilSelection = CouncilSelectionFields.extend({
  version: z.literal(COUNCIL_SELECTION_VERSION),
  judges: z.array(CouncilSelectedJudgeSchema),
});
const ObservedCouncilSelectionSchema = CouncilSelectionFields.extend({
  version: z.literal(COUNCIL_OBSERVED_SELECTION_VERSION),
  judges: z.array(ObservedCouncilSelectedJudge),
});
export const CouncilSelectionSchema = z.discriminatedUnion(
  "version", [LegacyCouncilSelection, ObservedCouncilSelectionSchema],
).refine(({ anchor_date, mode, judges, window }) =>
  window.includes(anchor_date) && unique(judges.map(judge => judge.tenant))
  && judges.every(judge => judge.dates.every(day => window.includes(day)))
  && (mode === "scheduled" ? judges.every(judge => judge.status === "active")
    : judges.length > 0 && judges.every(judge => judge.dates.length === 1 && judge.dates[0] === anchor_date))
).meta({
  version: COUNCIL_OBSERVED_SELECTION_VERSION,
  readCompatibility: "Read original and observed selections; a model observation does not authorize work without a ready preparation.",
  changelog: [
    { version: COUNCIL_OBSERVED_SELECTION_VERSION, change: "Separate a model-free tenant from a model selected but not yet observed." },
    { version: COUNCIL_SELECTION_VERSION, change: "Bind judge-local server overrides to the selected model." },
  ],
});
export type CouncilSelection = z.infer<typeof CouncilSelectionSchema>;
export type CouncilSelectedJudge = CouncilSelection["judges"][number];

export const PreparedCellStartupSchema = z.strictObject({
  identity: PreparedCellIdentitySchema,
  trial: z.boolean(),
  model: SelectedModelSchema,
  deadline_uptime_ms: z.int().positive(),
});
export type PreparedCellStartup = z.infer<typeof PreparedCellStartupSchema>;

export const JudgeCostsSchema = z.strictObject({
  model_calls: z.int().nonnegative(),
  tokens_in: z.int().nonnegative(),
  tokens_out: z.int().nonnegative(),
  model_seconds: z.number().nonnegative(),
});
export const PreparedOutcomeSchema = z.enum(["completed", "nothing_to_do", "stopped_on_deadline"]);
export const CouncilOutcomeSchema = PreparedOutcomeSchema.or(z.literal("failed"));
export const CouncilRunRecordSchema = z.strictObject({
  version: z.literal(COUNCIL_RUN_RECORD_VERSION),
  date: CouncilDateSchema,
  run_id: RunIdSchema,
  judge_id: SlugSchema.max(64),
  evaluation_step: z.enum(["select_judge_work", "evaluate_work_part", "combine_judge_results"]),
  work_part_index: z.int().nonnegative().nullable(),
  work_part_count: z.int().nonnegative(),
  outcome: CouncilOutcomeSchema,
  fault: z.literal("raised").nullable(),
  started_at: TimestampSchema,
  seconds_spent: z.number().nonnegative(),
  model_calls: JudgeCostsSchema.shape.model_calls.nullable(),
  tokens_in: JudgeCostsSchema.shape.tokens_in.nullable(),
  tokens_out: JudgeCostsSchema.shape.tokens_out.nullable(),
  model_seconds: JudgeCostsSchema.shape.model_seconds.nullable(),
  refused_ledger: LedgerNameSchema.nullable().default(null),
}).refine(record => (record.outcome === "failed") === (record.fault === "raised")
  && (record.refused_ledger === null || record.outcome === "failed" && record.evaluation_step === "combine_judge_results")
  && (record.evaluation_step === "evaluate_work_part") === (record.work_part_index !== null)
  && (record.work_part_index === null || record.work_part_index < record.work_part_count));
export type CouncilRunRecord = z.infer<typeof CouncilRunRecordSchema>;
export const CouncilRunRecordContract = { schema: CouncilRunRecordSchema, schemaVersion: COUNCIL_RUN_RECORD_VERSION };

export const JudgeWorkRatesSchema = z.strictObject({
  drawn_pairs_per_minute: z.number().nonnegative().nullable(),
  cgroup_nr_throttled: z.int().nonnegative().nullable(),
  cgroup_throttled_usec: z.int().nonnegative().nullable(),
}).refine(value => (value.cgroup_nr_throttled === null) === (value.cgroup_throttled_usec === null));
export type PreparedCosts = z.infer<typeof JudgeCostsSchema> & Partial<z.infer<typeof JudgeWorkRatesSchema>>
  & { outcome: z.infer<typeof PreparedOutcomeSchema> };

export const PreparedJudgeErrorSchema = z.strictObject({
  code: z.enum(["INVALID_REQUEST", "CELL_REFUSED", "ALREADY_ATTEMPTED", "JUDGE_FAILED", "CANCELLED"]),
});
