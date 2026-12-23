/** Which daily files does the live telemetry branch hold beyond each ledger's compacted history? */
import { z } from "zod";
import { validRecordedInstant } from "../observation-order";
import { LedgerNameSchema } from "./envelope.schema";
import { CountSchema, PositiveCountSchema, reject, Sha256Schema, TimestampSchema } from "./primitives";
import { AccountingDaySchema } from "./recorded-instant.schema";

// frontend/src/lib/data/live-index.ts is the site's hand copy of this shape and stamp.
export const LIVE_INDEX_VERSION = "2026-11-29" as const;

export const LiveDayEntrySchema = z.strictObject({
  covers: AccountingDaySchema,
  rows: CountSchema,
  bytes: CountSchema,
  file_sha256: Sha256Schema,
  // Raw files of this day that could not be read and were left out.
  set_aside: CountSchema.default(0),
});
export type LiveDayEntry = z.infer<typeof LiveDayEntrySchema>;

export const LiveLedgerRecordSchema = z.strictObject({
  compact_through: AccountingDaySchema.nullable().default(null),
  days: z.array(LiveDayEntrySchema).min(1),
}).superRefine((record, ctx) => {
  let previous = record.compact_through ?? "";
  for (const day of record.days) {
    if (day.covers <= previous) reject(ctx, "live days must ascend without repeats, each after compact_through");
    previous = day.covers;
  }
});
export type LiveLedgerRecord = z.infer<typeof LiveLedgerRecordSchema>;

export const LiveIndexSchema = z.strictObject({
  version: z.literal(LIVE_INDEX_VERSION),
  generated_at_utc: TimestampSchema.refine(validRecordedInstant, "must be a valid UTC instant"),
  max_tail_days: PositiveCountSchema,
  ledgers: z.partialRecord(LedgerNameSchema, LiveLedgerRecordSchema),
}).meta({
  version: LIVE_INDEX_VERSION,
  readCompatibility: "current_only; the publisher rebuilds the whole branch, and the site reads this stamp",
  changelog: [{ version: LIVE_INDEX_VERSION, change: "Initial shape: uncompacted live daily files per ledger." }],
});
export type LiveIndex = z.infer<typeof LiveIndexSchema>;
