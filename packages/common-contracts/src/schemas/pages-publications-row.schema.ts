/** What did one Pages publication workflow run decide, build and deploy? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, SchemaVersionSchema, TimestampSchema, reject,
} from "./primitives";
import { validRecordedInstant } from "../observation-order";
import { AccountingDaySchema } from "./recorded-instant.schema";

export const PAGES_PUBLICATION_ROW_VERSION = "2026-11-29" as const;
export const PagesTriggerSchema = z.enum(["schedule", "workflow_run", "workflow_dispatch", "other"]);
export const PagesJobConclusionSchema = z.enum([
  "success", "failure", "cancelled", "skipped", "timed_out", "not_run", "other",
]);
export type PagesJobConclusion = z.infer<typeof PagesJobConclusionSchema>;
export const PagesOutcomeSchema = z.enum([
  "deployed", "skipped_by_decide", "ignored_trigger", "cancelled",
  "decide_failed", "build_failed", "deploy_failed", "other",
]);
export type PagesOutcome = z.infer<typeof PagesOutcomeSchema>;
export const PagesDecisionReasonSchema = z.enum([
  "manual_dispatch", "non_default_branch", "ci_blocked", "same_as_deployed", "ci_not_verified",
  "ci_verified_data_only", "code_differs_from_ci", "unsupported_event", "not_evaluated", "other",
]);
export type PagesDecisionReason = z.infer<typeof PagesDecisionReasonSchema>;

export const PagesPublicationRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(PAGES_PUBLICATION_ROW_VERSION),
  date: AccountingDaySchema.describe("UTC day the run was recorded."),
  workflow_run_id: z.int().min(1).describe("GitHub Actions workflow run identifier."),
  workflow_run_attempt: z.int().min(1).describe("GitHub Actions run attempt number."),
  trigger_event: PagesTriggerSchema.describe("Workflow event that started the run."),
  target_sha: CommitShaSchema.describe("Commit the run evaluated or built."),
  recorded_at_utc: TimestampSchema.refine(validRecordedInstant, "must be a valid UTC instant")
    .describe("UTC instant the run outcome was recorded."),
  publish_decided: z.boolean().nullable().default(null)
    .describe("Whether decide approved publication; null when decide did not complete."),
  decision_reason: PagesDecisionReasonSchema.describe("Why the gate published or skipped, or not_evaluated."),
  outcome: PagesOutcomeSchema.describe("How the run ended, from the decide, build and deploy results."),
  decide_conclusion: PagesJobConclusionSchema.describe("Result of the decide job."),
  build_conclusion: PagesJobConclusionSchema.describe("Result of the build job."),
  deploy_conclusion: PagesJobConclusionSchema.describe("Result of the deploy job."),
  site_bytes: CountSchema.nullable().default(null)
    .describe("Built site size in bytes; null when no site was built."),
  site_files: CountSchema.nullable().default(null)
    .describe("Built site file count; null when no site was built."),
}).superRefine((row, ctx) => {
  if ((row.site_bytes === null) !== (row.site_files === null)) {
    reject(ctx, "site_bytes and site_files must both be present or both be null");
  }
  if (row.outcome === "deployed" && row.deploy_conclusion !== "success") {
    reject(ctx, "deployed outcome requires deploy_conclusion to be success");
  }
  if (row.outcome === "skipped_by_decide"
    && (row.decide_conclusion !== "success" || row.publish_decided !== false)) {
    reject(ctx, "skipped_by_decide requires decide_conclusion success and publish_decided false");
  }
}).meta({
  version: PAGES_PUBLICATION_ROW_VERSION,
  changelog: [
    {
      version: PAGES_PUBLICATION_ROW_VERSION,
      change: "Initial shape: Pages outcomes, job conclusions, decision reason, and size.",
      why: "Operations tracks publication cadence, skips, cancellations, and failures.",
    },
  ],
});
export type PagesPublicationRow = z.infer<typeof PagesPublicationRowSchema>;
export const PagesPublicationRowContract = {
  schemaVersion: PAGES_PUBLICATION_ROW_VERSION, schema: PagesPublicationRowSchema,
} as const;
