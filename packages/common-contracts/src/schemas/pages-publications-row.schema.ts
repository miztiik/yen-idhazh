/** What did one Pages publication workflow run decide, build and deploy? */
import { z } from "zod";
import {
  CommitShaSchema, CountSchema, SchemaVersionSchema, TimestampSchema, reject,
} from "./primitives";
import { validRecordedInstant } from "../observation-order";
import { AccountingDaySchema } from "./recorded-instant.schema";

// backend/idhazh/contracts/pages_publication.py owns this row; this is its hand copy, held in step by test_ledger_column_parity.py.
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
  date: AccountingDaySchema,
  workflow_run_id: z.int().min(1),
  workflow_run_attempt: z.int().min(1),
  trigger_event: PagesTriggerSchema,
  target_sha: CommitShaSchema,
  recorded_at_utc: TimestampSchema.refine(validRecordedInstant, "must be a valid UTC instant"),
  publish_decided: z.boolean().nullable().default(null),
  decision_reason: PagesDecisionReasonSchema,
  outcome: PagesOutcomeSchema,
  decide_conclusion: PagesJobConclusionSchema,
  build_conclusion: PagesJobConclusionSchema,
  deploy_conclusion: PagesJobConclusionSchema,
  site_bytes: CountSchema.nullable().default(null),
  site_files: CountSchema.nullable().default(null),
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
