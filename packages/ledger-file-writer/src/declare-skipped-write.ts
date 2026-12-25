/** What does a refused raw write report? */
import { z } from "zod";

export const LedgerWriteSkippedSchema = z.strictObject({
  event: z.literal("ledger_write_skipped"),
  ledger: z.string().min(1).max(80),
  family: z.string().min(1).max(80),
  lifecycle_status: z.enum(["paused", "retired"]),
  row_count: z.int().nonnegative(),
});
