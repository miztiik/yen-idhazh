/** What may a Council cell ask the prepared Guardrails worker to do? */
import { z } from "zod";
import {
  ArtifactFileSchema, CouncilReadyReceiptSchema, FileBytesSchema, JudgeCostsSchema,
  PreparedCellIdentitySchema, PreparedCellStartupSchema, PreparedOutcomeSchema,
} from "@idhazh/common-contracts";

export const GUARDRAILS_JUDGE_ID = "model-guardrails-judge";
export {
  ArtifactFileSchema, COUNCIL_FILE_VERSION, CouncilInvocationSchema, CouncilCellSchema,
  FileBytesSchema, JudgeCostsSchema, PreparedJudgeErrorSchema, SelectedModelSchema,
} from "@idhazh/common-contracts";
export type { CouncilCell } from "@idhazh/common-contracts";
export { COUNCIL_DIRECTORY, councilHostUptimeMs } from "@idhazh/serve-pipeline-apis/council-files";

export const PreparedJudgeIdentitySchema = PreparedCellIdentitySchema.safeExtend({
  judge_id: z.literal(GUARDRAILS_JUDGE_ID),
});
export type PreparedJudgeIdentity = z.infer<typeof PreparedJudgeIdentitySchema>;

export const PreparedJudgeRequestSchema = PreparedJudgeIdentitySchema.safeExtend({
  remaining_ms: z.int().nonnegative().optional(),
});

export const ReadyReceiptSchema = CouncilReadyReceiptSchema.extend({
  judge_id: z.literal(GUARDRAILS_JUDGE_ID),
  files: z.tuple([ArtifactFileSchema]),
});

export const PreparedJudgeStartupSchema = PreparedCellStartupSchema.extend({
  identity: PreparedJudgeIdentitySchema,
});
export type PreparedJudgeStartup = z.infer<typeof PreparedJudgeStartupSchema>;

export const PreparedJudgeResultSchema = PreparedJudgeIdentitySchema.safeExtend({
  ...JudgeCostsSchema.shape,
  outcome: PreparedOutcomeSchema,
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
