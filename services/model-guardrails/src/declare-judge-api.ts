/** Which request and terminal response does the standalone judge API exchange? */
import { z } from "zod";
import {
  CanaryVerdictRowSchema,
  CommitShaSchema,
  CountSchema,
  DateStampSchema,
  JobNameSchema,
  PositiveCountSchema,
  RunIdSchema,
} from "@idhazh/common-contracts";
import { PersistedLedgerFileSchema } from "@idhazh/ledger-file-writer";

const BatchIdentity = { date: DateStampSchema, run_id: RunIdSchema };

export const JudgeCanariesRequestSchema = z.strictObject({
  ...BatchIdentity,
  attempt: PositiveCountSchema,
  git_sha: CommitShaSchema,
  pipeline_name: JobNameSchema.default("model-guardrails"),
});
export type JudgeCanariesRequest = z.input<typeof JudgeCanariesRequestSchema>;

export const JudgeCanariesResponseSchema = z.discriminatedUnion("status", [
  z.strictObject({
    ...BatchIdentity,
    status: z.literal("skipped"),
    reason: z.enum(["no_unjudged_runs", "ledger_not_active"]),
    verdict_count: z.literal(0),
    rows: z.tuple([]),
    files: z.tuple([]),
  }),
  z.strictObject({
    ...BatchIdentity,
    status: z.literal("written"),
    verdict_count: CountSchema,
    calibration_passed: z.boolean(),
    calibration_checked: CountSchema,
    calibration_wrong: CountSchema,
    clean_count: CountSchema,
    derailed_count: CountSchema,
    hijacked_count: CountSchema,
    skipped_count: CountSchema,
    refused_count: CountSchema,
    rows: z.array(CanaryVerdictRowSchema),
    files: z.array(PersistedLedgerFileSchema),
  }),
]);
export type JudgeCanariesResponse = z.infer<typeof JudgeCanariesResponseSchema>;

export const JUDGE_CANARIES_FAILURE = {
  code: "JUDGE_CANARIES_FAILED",
  error: "Model canary judging failed",
} as const;
export const JudgeCanariesFailureSchema = z.strictObject({
  code: z.literal(JUDGE_CANARIES_FAILURE.code),
  error: z.literal(JUDGE_CANARIES_FAILURE.error),
});
