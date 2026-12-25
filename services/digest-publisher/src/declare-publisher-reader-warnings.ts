/** Which warnings from the publication and ledger readers does the publisher pass on? */
import { DateStampSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const LedgerWriteSkippedSchema = z.strictObject({
  event: z.literal("ledger_write_skipped"),
  ledger: z.string().min(1).max(80),
  family: z.string().min(1).max(80),
  lifecycle_status: z.enum(["paused", "retired"]),
  row_count: z.int().nonnegative(),
});

export const DayMetricsWarningSchema = z.strictObject({
  event: z.literal("day-metrics-ledger-read"),
  ledger: z.enum(["summary-quality-evals", "item-health"]),
  date: DateStampSchema,
  path: z.string().min(1).max(512),
  kind: z.enum(["index", "index-missing", "raw", "compact", "lost", "settled-cell"]),
  cell: z.string().max(80).optional(),
});

export const ConsoleBandHostWarningSchema = z.strictObject({
  event: z.literal("console-band-host-evidence"),
  ledger: z.enum(["host-fingerprint", "task-performance"]),
  day: DateStampSchema,
  path: z.string().min(1).max(512),
  kind: z.enum(["index", "index-missing", "raw", "compact", "lost", "duplicate-serving"]),
});

export const IncompatibleEmbeddingsWarningSchema = z.strictObject({
  event: z.literal("search-index.incompatible-embeddings"),
  date: DateStampSchema,
  model_id: z.string().max(200),
  dimensions: z.int().nonnegative(),
  dtype: z.string().max(16),
});

export const InvalidVectorWarningSchema = z.strictObject({
  event: z.literal("search-index.invalid-vector"),
  date: DateStampSchema,
  item_id: z.string().max(128),
  dimensions: z.int().nonnegative(),
});
