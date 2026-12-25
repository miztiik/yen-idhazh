/** Which bounded site and corpus facts may be sent to the supervisor? */
import { DateStampSchema } from "@idhazh/common-contracts";
import { LedgerWriteSkippedSchema } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import {
  ConsoleBandHostWarningSchema, DayMetricsWarningSchema, IncompatibleEmbeddingsWarningSchema,
  InvalidVectorWarningSchema,
} from "../../../backend/digest-publication/src/declare-publication-warnings";

export const PublisherSiteBudgetDiagnosticSchema = z.strictObject({
  code: z.literal("PUBLISHER_SITE_BUDGET_WARNING"),
  size_mb: z.number().finite().nonnegative(),
  budget_mb: z.number().finite().positive(),
  headroom_mb: z.number().finite().nonnegative(),
});

export const PublisherCorpusDropDiagnosticSchema = z.strictObject({
  event: z.literal("optional_corpus_group_dropped"),
  code: z.enum([
    "handoff", "settings", "seal", "snapshot", "prior_receipt", "stage", "cutoff",
    "attempt_already_recorded", "unsupported_ledger_format",
  ]),
});
export type PublisherCorpusDropCode = z.infer<typeof PublisherCorpusDropDiagnosticSchema>["code"];

export const PublisherSkippedHistoryDiagnosticSchema = z.strictObject({
  event: z.literal("published-history-file-skipped"),
  day: DateStampSchema,
  path: z.string().min(1).max(512),
  reason: z.literal("unreadable-ledger-file"),
});

export const PublisherPerformanceGapDiagnosticSchema = z.strictObject({
  event: z.literal("publisher_task_performance_unavailable"),
  run_id: z.string().min(1).max(64),
  step: z.string().regex(/^[a-z0-9_-]{1,64}$/),
});

export const PublisherWarningDiagnosticSchema = z.discriminatedUnion("event", [
  PublisherSkippedHistoryDiagnosticSchema, PublisherPerformanceGapDiagnosticSchema,
  DayMetricsWarningSchema, ConsoleBandHostWarningSchema, IncompatibleEmbeddingsWarningSchema,
  InvalidVectorWarningSchema, LedgerWriteSkippedSchema,
]);
