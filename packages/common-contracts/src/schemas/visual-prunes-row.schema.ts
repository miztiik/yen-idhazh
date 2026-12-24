/** What did one cleanup pass over the rendered visuals find, take and leave behind? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, RunIdSchema, SchemaVersionSchema, reject,
} from "./primitives";

// backend/idhazh/contracts/visual_prune.py owns this row; this is its hand copy, held in step by test_ledger_column_parity.py.
export const VISUAL_PRUNE_ROW_VERSION = "2026-12-24" as const;

export const VisualPruneRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(VISUAL_PRUNE_ROW_VERSION),
  date: DateStampSchema,
  run_id: RunIdSchema,
  policy_months: z.int().min(-1),
  max_deletes_per_run: CountSchema,
  dry_run: z.boolean(),
  cutoff_date: DateStampSchema.nullable().default(null),
  window_start: DateStampSchema.nullable().default(null),
  window_end: DateStampSchema.nullable().default(null),
  candidates_found: CountSchema,
  deleted: CountSchema,
  skipped_by_fuse: CountSchema,
  fuse_tripped: z.boolean(),
  bytes_reclaimed: CountSchema,
  oldest_kept: DateStampSchema.nullable().default(null),
  payload_bytes_before: CountSchema,
  payload_bytes_after: CountSchema,
}).superRefine((row, ctx) => {
  if (row.fuse_tripped !== (row.skipped_by_fuse > 0)) {
    reject(ctx, "fuse_tripped and skipped_by_fuse must say the same thing");
  }
  if ((row.policy_months < 0) !== (row.cutoff_date === null)) {
    reject(ctx, "a switched-off policy has no cutoff, and a live one has one");
  }
  if ((row.window_start === null) !== (row.window_end === null)) {
    reject(ctx, "the candidate window has both endpoints or neither");
  }
  if (row.window_start !== null && row.window_end !== null && row.window_start > row.window_end) {
    reject(ctx, "the candidate window starts after it ends");
  }
  if (row.payload_bytes_after > row.payload_bytes_before) {
    reject(ctx, "a cleanup cannot grow the tree it walks");
  }
  if (row.payload_bytes_before - row.payload_bytes_after !== row.bytes_reclaimed) {
    reject(ctx, "bytes_reclaimed must be the difference the two measurements show");
  }
  if (row.dry_run) {
    if (row.deleted !== 0 || row.bytes_reclaimed !== 0) {
      reject(ctx, "a dry run deletes nothing and reclaims nothing");
    }
  } else if (row.deleted + row.skipped_by_fuse !== row.candidates_found) {
    reject(ctx, "a live run either deleted a candidate or the fuse held it back, so the two have to add up to what it found");
  }
}).meta({
  version: VISUAL_PRUNE_ROW_VERSION,
  changelog: [
    {
      version: VISUAL_PRUNE_ROW_VERSION,
      change: "Candidates leave out pictures the publication inventory still names.",
      why: "Every build refuses a named file that is missing.",
    },
    {
      version: "2026-10-03T16:19",
      change: "Byte totals cover the named candidate window.",
      why: "A whole-tree total reads more files as the archive grows.",
    },
    {
      version: "2026-10-03T15:00",
      change: "Candidates and oldest kept are limited to the named period window.",
      why: "A scheduled cleanup reads a fixed period window and names it in the report.",
    },
    {
      version: "2026-09-06T13:00",
      change: "Initial shape: the policy in force, the cutoff it computed, what it found.",
      why: "The cleanup counted what it deleted into a job log that GitHub keeps.",
    },
  ],
});
export type VisualPruneRow = z.infer<typeof VisualPruneRowSchema>;
export const VisualPruneRowContract = {
  schemaVersion: VISUAL_PRUNE_ROW_VERSION, schema: VisualPruneRowSchema,
} as const;
