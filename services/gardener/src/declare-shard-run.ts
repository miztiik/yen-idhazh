/** Who runs a shard of the Gardener's tasks, and what does one run hand back before any of it lands? */
import { CommitShaSchema, DateStampSchema, RunIdSchema } from "@idhazh/common-contracts";
import type { GardenerEventData } from "@idhazh/common-contracts";
import { z } from "zod";
import { isUtcDay } from "./name-utc-periods";

// The name of the workflow job that runs a shard, which is also the `job` of every row and file the shard writes.
// It sits inside the unit id of every record already committed, so it is a protocol constant and never a knob.
export const SHARD_JOB = "run-tasks" as const;

// Everything about one run that the library takes as given: it reads no environment, no clock for the day and no
// git, so whoever calls it, a route or an operator's command or a test, says each of these once.
export const ShardIdentitySchema = z.strictObject({
  run_id: RunIdSchema.describe("The plan job's id for this wake, `<UTC day>-<workflow run id>`; every record of the wake names it."),
  attempt: z.int().min(1).describe("The workflow run attempt."),
  shard: z.int().min(0).describe("Which shard of the wake this is."),
  revision: CommitShaSchema.describe("The commit the checkout is at; a file a task files names it, so the file can be traced to the code that wrote it."),
  today: DateStampSchema.refine(isUtcDay, "a real UTC day").describe("The UTC day of the wake, read once: every age is counted from it, never from a clock."),
});
export type ShardIdentity = z.infer<typeof ShardIdentitySchema>;

// Two readings a run takes of time, handed in so a test can pin both: the wall clock, for the instant a record says
// the shard's work ended, and a clock that only moves forward, for how long each task ran.
export type ShardClock = Readonly<{
  // UTC, in milliseconds since the epoch.
  now: () => number;
  // In milliseconds from any fixed start; only differences of it mean anything.
  elapsed: () => number;
}>;

/** The clocks of this process. */
export const SYSTEM_CLOCK: ShardClock = { now: () => Date.now(), elapsed: () => performance.now() };

// The closed words a refused shard says why, and only the ones this library can mean. The landing adds its own
// words beside them; none of these is a sentence, and none quotes what a task or a file said.
export const SHARD_RUN_CHECK_IDS = [
  // A declaration no task serves as declared, or a history task, which only its own job runs.
  "task-not-served",
  // A path a task touched that lies outside the folders its declaration owns.
  "path-not-owned",
  // A path a task touched that is not a clean repository-relative path.
  "path-malformed",
  // A report a task filed that is not a fresh raw file of a ledger it appends to, under the wake's day.
  "append-outside-day",
  // The shard's own record was not filed: the family it writes into takes no new rows.
  "record-not-filed",
  // The shard's own record is somewhere other than the raw day folder of the Gardener's ledger.
  "record-misplaced",
] as const;
export type ShardRunCheckId = (typeof SHARD_RUN_CHECK_IDS)[number];

/** Why the shard was refused, and which task and path it concerns when one does. */
export type ShardCheck = Readonly<{ id: ShardRunCheckId; task: string | null; path: string | null }>;

/** How one task ended: the data of its finished event, with every list in full. */
export type FinishedTask = GardenerEventData<"TaskFinished">;

type ShardRunFacts = Readonly<{
  // Each task that ran, in run order. A shard refused after some of its tasks ran still says how those ended.
  finished: readonly FinishedTask[];
  // What the shard's tasks downloaded to read, or null when nobody measured it.
  downloaded_bytes: number | null;
  // Whether that passed `max_downloaded_mb`; a shard over it is a code defect.
  over_budget: boolean;
}>;

/** A shard that wrote its record: what it came to, for whoever lands it. Nothing here has been staged or pushed. */
export type FiledShardRun = ShardRunFacts & Readonly<{
  check: null;
  // The shard's one record, repository-relative and POSIX.
  record: string;
  // Every file a live task wrote, sorted. A dry run's writes are only reported, so they are not here.
  written: readonly string[];
  // Every file a live task deleted, sorted. What a collection task takes is on GitHub, not in the repository.
  deleted: readonly string[];
  // Every report a task filed through the ledger door, sorted, whether the task was live or not: a report is what
  // a dry run is for. A path can be in both `written` and `appended`.
  appended: readonly string[];
}>;

/** A shard a check refused. It has no record, and nothing of it lands. */
export type RefusedShardRun = ShardRunFacts & Readonly<{ check: ShardCheck }>;

export type ShardRun = FiledShardRun | RefusedShardRun;
