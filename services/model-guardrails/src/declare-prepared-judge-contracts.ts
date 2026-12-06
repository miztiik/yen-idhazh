/** What may a Council cell ask the prepared Guardrails worker to do? */
import { uptime } from "node:os";
import { z } from "zod";
import {
  CommitShaSchema, RunIdSchema, Sha256Schema, SlugSchema,
} from "@idhazh/common-contracts";

export const GUARDRAILS_JUDGE_ID = "model-guardrails-judge";
export const COUNCIL_DIRECTORY = "backend/var/council";
export const COUNCIL_FILE_VERSION = "2026-11-05";

// OS uptime is shared across processes and exposed in whole seconds.
export const councilHostUptimeMs = () => Math.floor(uptime()) * 1_000;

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

export const PreparedJudgeIdentitySchema = CouncilCellSchema.extend({
  judge_id: z.literal(GUARDRAILS_JUDGE_ID),
  preparation_sha256: Sha256Schema,
}).refine(cell => cell.shard < cell.shards);
export type PreparedJudgeIdentity = z.infer<typeof PreparedJudgeIdentitySchema>;

export const PreparedJudgeRequestSchema = PreparedJudgeIdentitySchema.safeExtend({
  remaining_ms: z.int().nonnegative().optional(),
});

export const FileBytesSchema = z.strictObject({
  size_bytes: z.int().nonnegative(),
  sha256: Sha256Schema,
});
export const ArtifactFileSchema = FileBytesSchema.extend({ path: z.string().min(1) });
export const ReadyReceiptSchema = CouncilInvocationSchema.extend({
  version: z.literal(COUNCIL_FILE_VERSION),
  judge_id: z.literal(GUARDRAILS_JUDGE_ID),
  date: z.iso.date(),
  state: z.literal("ready"),
  shards: z.int().positive(),
  files: z.tuple([ArtifactFileSchema]),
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

export const PreparedJudgeStartupSchema = z.strictObject({
  identity: PreparedJudgeIdentitySchema,
  trial: z.boolean(),
  model: SelectedModelSchema,
  deadline_uptime_ms: z.int().positive(),
});
export type PreparedJudgeStartup = z.infer<typeof PreparedJudgeStartupSchema>;

export const JudgeCostsSchema = z.strictObject({
  model_calls: z.int().nonnegative(),
  tokens_in: z.int().nonnegative(),
  tokens_out: z.int().nonnegative(),
  model_seconds: z.number().nonnegative(),
});

export const PreparedJudgeResultSchema = PreparedJudgeIdentitySchema.safeExtend({
  ...JudgeCostsSchema.shape,
  outcome: z.enum(["completed", "nothing_to_do", "stopped_on_deadline"]),
  calibration_checked: z.int().nonnegative(),
  calibration_wrong: z.int().nonnegative(),
  calibration_passed: z.boolean(),
  verdict_file: FileBytesSchema.extend({ size_bytes: z.int().positive() }).nullable(),
}).refine(result =>
  result.calibration_wrong <= result.calibration_checked
  && result.calibration_checked <= result.model_calls
  && (!result.calibration_passed || result.calibration_wrong === 0)
  && (result.outcome !== "completed" || result.verdict_file !== null)
  && (result.outcome !== "nothing_to_do" || (
    result.verdict_file === null && result.calibration_passed
    && result.model_calls === 0 && result.calibration_checked === 0
    && result.tokens_in === 0 && result.tokens_out === 0 && result.model_seconds === 0
  )));
export type PreparedJudgeResult = z.infer<typeof PreparedJudgeResultSchema>;

export const PreparedJudgeErrorSchema = z.strictObject({
  code: z.enum(["INVALID_REQUEST", "CELL_REFUSED", "ALREADY_ATTEMPTED", "JUDGE_FAILED", "CANCELLED"]),
});
