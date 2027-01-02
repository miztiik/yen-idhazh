/** What did one Gardener task see, take and leave for the next pass in the run that ran it? */
import { z } from "zod";
import {
  DateStampSchema, RunIdSchema, SchemaVersionSchema, ServerJobSchema, SlugSchema, TimestampSchema, reject,
} from "./primitives";
import { GardenerFaultSchema, RecoveryNoteSchema, StopReasonSchema, stopFor } from "./gardener-fault.schema";

// One row per task per wake, whatever the task walked. This schema declares the persisted shape: the key
// order below is the physical column order, and `cone_bytes` and the four fold cells are retired but stay
// because committed files carry those columns.
//
// `stopped_because` says whether a pass cleared its backlog, and `fault` why one that stopped did. `recovered`
// lists the faults the pass recorded instead of stopping. Neither holds text the pass read: a word, a period
// and a member id are all either carries (Guardrail #11).
//
// `deleted` and `bytes_freed` mean the same on a dry run as on a live one: what the pass took, or would have
// taken. `dry_run` says which.
export const COLLECTION_PRUNE_ROW_VERSION = "2027-01-02" as const;

// A member's id as its own collection spells it: a GitHub artifact or run is a decimal number, and a ledger
// day is a period or a path. Nothing that could be read as an instruction.
export const MemberIdSchema = z.string().max(512).regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/);

// The two jobs that run a task, so no other job writes a row.
const TASK_JOBS: readonly string[] = ["run-tasks", "history"];

export const RecoverySchema = z.strictObject({
  note: RecoveryNoteSchema.describe("What the pass did instead of stopping."),
  subject: MemberIdSchema.describe("The UTC day, month or year the note is about, or the id of the member it names."),
});
export type Recovery = z.infer<typeof RecoverySchema>;

const count = z.int().min(0);
const nullableCount = count.nullable().default(null);
const nullableDay = DateStampSchema.nullable().default(null);

const collectionPruneRowCells = z.strictObject({
  version: SchemaVersionSchema.default(COLLECTION_PRUNE_ROW_VERSION),
  date: DateStampSchema.describe("The UTC day the pass ran."),
  task: SlugSchema.describe("The name of the task's declaration, which is the file's stem under `config/gardener/`."),
  run_id: RunIdSchema,
  attempt: z.int().min(1).describe("Which attempt of that run; a re-run keeps its run and counts up."),
  job: ServerJobSchema.describe("The job that ran the task: `run-tasks`, or `history`, the one job that rewrites history."),
  shard: count.describe("Which shard of that job; two shards of one run each land their own record."),
  since: nullableDay.describe("The oldest day a member could be created on and still qualify; null when the window has no lower end."),
  until: nullableDay.describe("The newest day a member could be created on and still qualify, inclusive; null when the window has no upper end."),
  max_deletes_per_run: count.nullable().describe("The ceiling in force. Null is no ceiling at all. 0 is a survey."),
  dry_run: z.boolean().describe("True when the pass only reported; nothing was deleted."),
  candidates_seen: count.describe("Members the listing yielded before the pass stopped, within its period range; never the size of the collection."),
  selected: count.describe("Of those, how many the window held."),
  deleted: count.describe("How many the pass removed, or would have removed on a dry run."),
  bytes_freed: count.describe("What those deletes freed, or would free; 0 for members with no readable size."),
  stopped_because: StopReasonSchema.describe("Why the pass ended."),
  fault: GardenerFaultSchema.nullable().default(null).describe("Why a failed or deferred pass stopped; never the text of an error."),
  recovered: z.array(RecoverySchema).default(() => [])
    .describe("Faults the pass recorded instead of stopping, one note per period or member, in the order met."),
  resume_from: MemberIdSchema.nullable().default(null).describe(
    "The member the next pass begins at; on a dry run that walked from a mark, where a live pass would begin. "
    + "Null on an exhausted pass, and on one that failed before it could name a member."),
  handled_through: nullableDay.describe(
    "The newest UTC day through which every member was handled by a pass with this row's `dry_run`; "
    + "the next pass starts the day after it."),
  duration_ms: count.describe("This task's own wall clock, not the shard's and not the push."),
  work_ended_at: TimestampSchema.describe("The UTC instant the shard finished its work and began to publish."),
  cone_bytes: nullableCount.describe("Retired: bytes of the shard's owned folders. New rows leave it null."),
  downloaded_bytes: nullableCount.describe("Bytes the shard fetched for its tasks, the same on every row of its record."),
  // The four fold cells record a fold that no longer runs; empty says "did not run", where 0 says "ran and found nothing".
  fold_dry_run: z.boolean().nullable().default(null),
  folded_days: nullableCount,
  folded_files: nullableCount,
  folded_months: nullableCount,
  stored_bytes: nullableCount.describe(
    "Bytes of the ledger data files this task keeps, totalled at the end of the pass. A compaction: the files its daily, "
    + "monthly and yearly compact indexes name; raw files not yet packed are not counted. The traces and digest-fragments "
    + "tasks: the files in the day folders the window keeps, today included; older files not yet deleted are not counted. "
    + "0 when there are none. Null for any other task, and when a pass could not total them: an error ended it, something "
    + "was left unread, or the window keeps every day."),
});
export type CollectionPruneRow = z.infer<typeof collectionPruneRowCells>;

// Twelve cross-field rules, each one a way a hand-written row could lie.
function checkCollectionPruneRow(row: CollectionPruneRow, ctx: z.RefinementCtx): void {
  if (!TASK_JOBS.includes(row.job)) reject(ctx, `job ${row.job} runs no task`, ["job"]);
  if (row.selected > row.candidates_seen) {
    reject(ctx, "the window cannot hold more members than the listing yielded", ["selected"]);
  }
  if (row.deleted > row.selected) reject(ctx, "a pass cannot delete a member the window did not hold", ["deleted"]);
  // A ceiling of 0 is a survey, which reports what a pass would take, so only a positive ceiling bounds `deleted`.
  if (row.max_deletes_per_run !== null && row.max_deletes_per_run > 0 && row.deleted > row.max_deletes_per_run) {
    reject(ctx, "deleted must not exceed the ceiling that was in force", ["max_deletes_per_run"]);
  }
  if (row.stopped_because === "exhausted" && row.resume_from !== null) {
    reject(ctx, "an exhausted pass has nothing left to resume from", ["resume_from"]);
  }
  if (row.stopped_because === "ceiling" && row.resume_from === null) {
    reject(ctx, "a pass its ceiling stopped names where the next one begins", ["resume_from"]);
  }
  if (row.fault !== null && row.stopped_because !== stopFor(row.fault)) {
    reject(ctx, `fault ${row.fault} ends a pass ${stopFor(row.fault)}, not ${row.stopped_because}`, ["fault"]);
  }
  if (row.stopped_because === "deferred" && row.fault === null) {
    reject(ctx, "a deferred pass names what deferred it in fault", ["fault"]);
  }
  if (row.since !== null && row.until !== null && row.since > row.until) {
    reject(ctx, "since is after until, so the window names no day", ["since"]);
  }
  // A window keeps at least the day a pass runs, so a mark on or after it would stop every later walk.
  if (row.handled_through !== null && row.handled_through >= row.date) {
    reject(ctx, "handled_through is on or after the day the pass ran", ["handled_through"]);
  }
  const fold = [row.fold_dry_run, row.folded_days, row.folded_files];
  if (fold.includes(null) && [...fold, row.folded_months].some(cell => cell !== null)) {
    reject(ctx, "a fold fills fold_dry_run, folded_days and folded_files, or none of them, and folded_months only beside them", ["fold_dry_run"]);
  }
  if (row.folded_days !== null && row.folded_files !== null && row.folded_files < row.folded_days + (row.folded_months ?? 0)) {
    reject(ctx, "every day and month a fold settles held at least one file it replaced", ["folded_files"]);
  }
}

export const CollectionPruneRowSchema = collectionPruneRowCells.superRefine(checkCollectionPruneRow).meta({
  version: COLLECTION_PRUNE_ROW_VERSION,
  changelog: [
    {
      version: "2027-01-02",
      change: "stored_bytes is also filled by the traces and digest-fragments tasks.",
      why: "Their files are never compacted, so they had no size reading.",
    },
    {
      version: "2027-01-01",
      change: "stored_bytes added as the last column; older rows read with none.",
      why: "Each ledger's files get a size reading, so storage growth can be charted.",
    },
    {
      version: "2026-10-09",
      change: "manual-action added as a failed fault; older rows read unchanged.",
      why: "A recognized refusal is red without being mislabeled as a code defect.",
    },
    {
      version: "2026-10-07",
      change: "fault, recovered and the deferred stop added; older rows read with none.",
      why: "A row says why a pass stopped and what it recovered instead of stopping.",
    },
    {
      version: "2026-09-17",
      change: "Earlier changes are in this file's git history.",
      why: "A changelog says what moved lately; git is the archive.",
    },
  ],
});

export const CollectionPruneRowContract = {
  schemaVersion: COLLECTION_PRUNE_ROW_VERSION,
  schema: CollectionPruneRowSchema,
} as const;
