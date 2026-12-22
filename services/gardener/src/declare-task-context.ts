/** What does a Gardener task receive when the runner calls it? */
import type { ServerJobSchema, TaskPolicy } from "@idhazh/common-contracts";
import type { z } from "zod";
import type { FileListing } from "./list-task-files";

// Everything a task may know about the run it is part of, and nothing it could use to reach outside what it owns.
// The policy is its own validated declaration; the rest is the run's identity, the checkout it works under, the
// folders the runner has already decided it may walk, and the listing of the files under the folders it owns or
// reads, which is where a task learns what is there. The task's ceiling is its policy's `max_deletes_per_run`.
//
// The fields keep the names of the persisted row and the finished-task event they end up in, so a shard maps a
// task's context and its pass onto them one to one.
export type TaskContext = Readonly<{
  // The checkout the task's `owns` folders are relative to: a local path, never one that leaves the process.
  repo_root: string;
  // The UTC day of the wake (`YYYY-MM-DD`). A task measures age from it, never from a clock.
  today: string;
  policy: TaskPolicy;
  run_id: string;
  attempt: number;
  job: z.infer<typeof ServerJobSchema>;
  shard: number;
  // The commit this checkout is at. A file the task writes through the ledger door names it, so the file can
  // be traced to the code that wrote it.
  git_sha: string;
  // The repository-relative folders this task walks, in the order it walks them, every one present in the commit.
  // A declared folder the commit does not hold yet is left out, so a task never lists `state/` to decide for
  // itself what is its own.
  owned_folders: readonly string[];
  // Every file under the folders this task owns or reads, and what each weighs. A task lists its members from
  // here and never from the disk, and fetches a folder through it before it opens a file inside.
  listing: FileListing;
  // The UTC year (`YYYY`), from the Gardener's config, before which no ledger holds a row. A compaction that
  // rebuilds an absent index looks for year and month files from it, and never further back.
  first_ledger_year: string;
  // The inclusive range a person named for this run, or null when the run is scheduled.
  operator_range: readonly [string, string] | null;
  // The inclusive range of periods this task may read: the person's range or the scheduled window the runner
  // built, or null. A compaction has no scheduled window because each step chooses its own periods.
  period_range: readonly [string, string] | null;
  // The milliseconds this shard may still run before its time budget is spent: never negative, zero once spent,
  // and null when the run has no budget, as a person's own command has none. A task reads it to decide whether its
  // next period fits and never reads a clock itself, so the shard's one clock is the runner's.
  time_left_ms: () => number | null;
}>;
