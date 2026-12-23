/** What is left of one UTC day and pipeline stage after an item-health month is folded? */
import { z } from "zod";
import { CountSchema, DateStampSchema, SchemaVersionSchema, reject } from "./primitives";

// backend/idhazh/contracts/item_health_summary.py owns this row; this is its hand copy, held in step by test_ledger_column_parity.py.
export const ITEM_HEALTH_SUMMARY_ROW_VERSION = "2026-09-27" as const;
const ItemStageSchema = z.enum(["plan", "fetch", "extract", "summarize", "visual", "publish"]);

export const ItemHealthSummaryRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(ITEM_HEALTH_SUMMARY_ROW_VERSION),
  date: DateStampSchema,
  stage: ItemStageSchema,
  items: z.int().min(1),
  failed: CountSchema,
  timed: CountSchema,
  p50_ms: CountSchema.nullable().default(null),
  p90_ms: CountSchema.nullable().default(null),
  max_ms: CountSchema.nullable().default(null),
  sum_ms: CountSchema.nullable().default(null),
}).superRefine((row, ctx) => {
  if (row.failed > row.items) reject(ctx, "more failures than rows");
  if (row.timed > row.items) reject(ctx, "more timed rows than rows");
  const { p50_ms: p50, p90_ms: p90, max_ms: max, sum_ms: sum } = row;
  const timing = [p50, p90, max, sum];
  if (row.timed === 0 && timing.some(value => value !== null)) {
    return reject(ctx, "a group that timed nothing carries no timing figures");
  }
  if (row.timed > 0 && timing.some(value => value === null)) {
    return reject(ctx, "a group that timed something carries all four timing figures");
  }
  if (row.timed > 0 && p50 !== null && p90 !== null && max !== null && sum !== null) {
    if (!(p50 <= p90 && p90 <= max)) reject(ctx, "the percentiles must not run past the maximum");
    if (sum < max) reject(ctx, "the total must not be smaller than its largest part");
  }
}).meta({
  version: ITEM_HEALTH_SUMMARY_ROW_VERSION,
  changelog: [
    {
      version: ITEM_HEALTH_SUMMARY_ROW_VERSION,
      change: "The stem was telemetry-aggregate-row, and the class is renamed with it.",
      why: "No field moved. The name now says it is one row of state/item-health-summary/.",
    },
    {
      version: "2026-09-14T01:30",
      change: "ItemStage gained visual.",
      why: "The enum is inlined here, so a name the event envelope gained moves this file.",
    },
    {
      version: "2026-08-30T20:00",
      change: "Initial shape: one row per (date, stage) folded from an item-health shard.",
      why: "The item-health census grows with every published day and nothing folded it.",
    },
  ],
});
export type ItemHealthSummaryRow = z.infer<typeof ItemHealthSummaryRowSchema>;
export const ItemHealthSummaryRowContract = {
  schemaVersion: ITEM_HEALTH_SUMMARY_ROW_VERSION, schema: ItemHealthSummaryRowSchema,
} as const;
