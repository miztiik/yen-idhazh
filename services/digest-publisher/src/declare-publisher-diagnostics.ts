/** Which bounded site and corpus facts may be sent to the supervisor? */
import { z } from "zod";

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
