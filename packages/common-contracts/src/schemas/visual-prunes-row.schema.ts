/** What did one cleanup pass over the rendered visuals find, take and leave behind? */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, RunIdSchema, SchemaVersionSchema, reject,
} from "./primitives";

// One row per pass of the Gardener's `visual-prune` task that walks its tree, dry run or not, filed into the
// `visual-prunes` ledger. This schema declares the persisted shape: the key order below is the physical column order.
// A pass that found nothing still files a row, because a series holding only the busy passes could not show a backlog
// shrinking.
//
// `skipped_by_fuse` is the field this row exists for. `deleted` is capped by `max_deletes_per_run`, so on its own it
// reads the same for a pass that cleared its backlog and for one that could not get near it; the pair says which. It
// means the same on a dry run as on a live one: the candidates the fuse would not let the pass reach, not everything
// still there afterwards, which on a dry run is every candidate. So `deleted + skipped_by_fuse` is `candidates_found`
// on a live pass, and falls short of it on a dry run by what a live pass would take.
//
// The byte cells measure the candidate days of the committed tree the cleanup walks, never the published site, which
// `tools/check-publication` measures on the built bundle.
export const VISUAL_PRUNE_ROW_VERSION = "2026-12-24" as const;

export const VisualPruneRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(VISUAL_PRUNE_ROW_VERSION),
  date: DateStampSchema.describe("The UTC day the pass ran."),
  run_id: RunIdSchema.describe("The run that did the cleaning."),
  policy_months: z.int().min(-1).describe(
    "The age window in force, in whole months, held to `retention.image_months`. -1 is no age window: nothing is a "
    + "candidate and the row only reports."),
  max_deletes_per_run: CountSchema.describe("The visual-prune declaration's `max_deletes_per_run` in force: the fuse."),
  dry_run: z.boolean().describe("True when the pass only reported; nothing was deleted."),
  cutoff_date: DateStampSchema.nullable().default(null).describe(
    "The first day the window keeps. Null when the policy is off, because a switched-off policy draws no line and a "
    + "stand-in date would read like one."),
  window_start: DateStampSchema.nullable().default(null)
    .describe("First expired UTC day in this pass's fixed candidate window."),
  window_end: DateStampSchema.nullable().default(null)
    .describe("Last expired UTC day in this pass's fixed candidate window."),
  candidates_found: CountSchema.describe(
    "Rendered visuals in the candidate window that the publication inventory no longer names."),
  deleted: CountSchema.describe("How many the pass removed. Always 0 on a dry run."),
  skipped_by_fuse: CountSchema.describe("Candidates the fuse would not let the pass reach, on a dry run as on a live one."),
  fuse_tripped: z.boolean().describe("Whether the backlog was larger than the fuse."),
  bytes_reclaimed: CountSchema.describe("What the deletions freed, measured. 0 on a dry run."),
  oldest_kept: DateStampSchema.nullable().default(null).describe(
    "`cutoff_date` when that day still holds a rendered visual after the pass, else null; it says nothing about "
    + "older days."),
  payload_bytes_before: CountSchema.describe(
    "The bytes under the candidate window's days before the cleanup: not the whole committed tree or the built site."),
  payload_bytes_after: CountSchema.describe("The same candidate days after the cleanup."),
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
