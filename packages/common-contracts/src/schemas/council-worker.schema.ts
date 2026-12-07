/** Which work and model may an owned Council judge process use? */
import { z } from "zod";
import { CommitShaSchema, RunIdSchema, Sha256Schema, SlugSchema } from "./primitives";

export const COUNCIL_FILE_VERSION = "2026-11-05";

export const CouncilInvocationSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: z.int().positive(),
  git_sha: CommitShaSchema,
});
export const CouncilCellSchema = CouncilInvocationSchema.extend({
  judge_id: SlugSchema,
  date: z.iso.date(),
  shard: z.int().nonnegative(),
  shards: z.int().positive(),
});
export type CouncilCell = z.infer<typeof CouncilCellSchema>;

export const PreparedCellIdentitySchema = CouncilCellSchema.extend({
  preparation_sha256: Sha256Schema,
}).refine(cell => cell.shard < cell.shards);

export const FileBytesSchema = z.strictObject({
  size_bytes: z.int().nonnegative(),
  sha256: Sha256Schema,
});
export const ArtifactFileSchema = FileBytesSchema.extend({ path: z.string().min(1) });
export const CouncilReadyReceiptSchema = CouncilInvocationSchema.extend({
  version: z.literal(COUNCIL_FILE_VERSION),
  judge_id: SlugSchema,
  date: z.iso.date(),
  state: z.literal("ready"),
  shards: z.int().positive(),
  files: z.array(ArtifactFileSchema).min(1),
  error: z.null().optional(),
  where: z.null().optional(),
});

export const SelectedModelSchema = z.strictObject({
  models_file: z.string().regex(/^models\/[a-z0-9][a-z0-9._-]*\.json$/),
  preset_sha256: Sha256Schema,
  model_id: SlugSchema,
  weights_sha256: Sha256Schema,
  server_overrides: z.record(z.string(), z.int()).default({}),
});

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
