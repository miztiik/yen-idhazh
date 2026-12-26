/** Why was a feed address retired, and on what evidence? */
import { z } from "zod";
import {
  DateStampSchema, RunIdSchema, SchemaVersionSchema, Sha256Schema, SlugSchema, STORED_ITEMS_NULLABLE_KEY, reject,
} from "./primitives";

// backend/idhazh/contracts/feed_retirement.py owns this row; this is its hand
// copy, held in step by test_native_typescript_bindings.py.
export const FEED_RETIREMENT_ROW_VERSION = "2026-09-17" as const;
export const RetirementCauseSchema = z.enum(["http_410", "low_yield"]);

export const FeedRetirementRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(FEED_RETIREMENT_ROW_VERSION),
  feed_id: SlugSchema,
  endpoint_key: Sha256Schema,
  retired_on: DateStampSchema,
  decided_by_run: RunIdSchema,
  cause: RetirementCauseSchema,
  evidence_run_ids: z.array(RunIdSchema).default([]).meta({ [STORED_ITEMS_NULLABLE_KEY]: true }),
  evidence_dates: z.array(DateStampSchema).default([]).meta({ [STORED_ITEMS_NULLABLE_KEY]: true }),
}).superRefine((row, ctx) => {
  const runs = row.evidence_run_ids.length;
  const dates = row.evidence_dates.length;
  if (row.cause === "http_410" && (runs === 0 || dates > 0)) {
    reject(ctx, "an http_410 retirement names the runs that read the 410");
  }
  if (row.cause === "low_yield" && (dates === 0 || runs > 0)) {
    reject(ctx, "a low_yield retirement names the days it stayed under the mark");
  }
  if (new Set(row.evidence_run_ids).size !== runs) {
    reject(ctx, "evidence_run_ids must name distinct runs", ["evidence_run_ids"]);
  }
  if (new Set(row.evidence_dates).size !== dates) {
    reject(ctx, "evidence_dates must name distinct days", ["evidence_dates"]);
  }
}).meta({
  version: FEED_RETIREMENT_ROW_VERSION,
  changelog: [
    {
      version: FEED_RETIREMENT_ROW_VERSION,
      change: "RetirementCause gained low_yield, and evidence_dates beside evidence_run_ids.",
      why: "A source that answers and never reads had no way to stop being asked.",
    },
    {
      version: "2026-09-02T20:00",
      change: "Initial shape: the feed, the endpoint, the day, the deciding run, the cause.",
      why: "Only a person could stop the pipeline asking a dead address.",
    },
  ],
});
export type FeedRetirementRow = z.infer<typeof FeedRetirementRowSchema>;
export const FeedRetirementRowContract = {
  schemaVersion: FEED_RETIREMENT_ROW_VERSION, schema: FeedRetirementRowSchema,
} as const;
