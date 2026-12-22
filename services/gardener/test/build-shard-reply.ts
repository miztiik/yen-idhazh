/** Which shard replies do the Gardener's tests say, each one what a real shard would say and nothing the contract refuses? */
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import type { RunGardenerShardResult, TaskSummary } from "../src/declare-run-gardener-shard";

export const RECORD = "state/raw/gardener/2026/09/27/0b6f8a52-4f0e-4c55-9a7a-3d1b2c9e7f10.parquet";
export const COMMIT = "a".repeat(40);
export const OTHER_COMMIT = "b".repeat(40);

/** A task that finished its work for the wake: it deleted one file and stopped because nothing was left. */
export function buildTaskSummary(task: string, changes: Partial<TaskSummary> = {}): TaskSummary {
  return {
    task, outcome: "done", dry_run: false, collection: null, taken_count: 1, written_count: 0, bytes_freed: 10, stopped_because: "exhausted",
    resume_from: null, fault: null, error: null, where: null, recovered: [], periods: null, ...changes,
  };
}

/** A task a code defect stopped while it worked on one file. */
export function buildFailedTaskSummary(task: string, changes: Partial<TaskSummary> = {}): TaskSummary {
  return buildTaskSummary(task, {
    outcome: "failed", taken_count: 0, bytes_freed: 0, stopped_because: "failed", resume_from: "state/traces/2026/09/20/a.jsonl",
    fault: "raised", error: "KeyError", where: "src/run-shard.ts:302", ...changes,
  });
}

/** A shard of one task whose commit landed on main on its first try. */
export function buildLandedReply(changes: Partial<RunGardenerShardResult> = {}): RunGardenerShardResult {
  return {
    version: GARDENER_SCHEMA_VERSION, status: "ran", shard: 0, tasks: ["old-days"], landing: "landed", stopped_because: null, push_try: 1,
    push_tries: 6, commit: COMMIT, record: RECORD, stale_paths: [], stale_count: 0, downloaded_bytes: null, over_budget: false,
    max_downloaded_mb: 128, check: null, error: null, where: null, finished: [buildTaskSummary("old-days")], ...changes,
  };
}

/** A shard whose commit did not come to rest: `landing` and its companions are the caller's, so the reply says what they say. */
export function buildReply(ending: "stale" | "lost" | "refused" | "already-on-main", changes: Partial<RunGardenerShardResult> = {}): RunGardenerShardResult {
  const resting = { landing: ending, commit: ending === "already-on-main" ? OTHER_COMMIT : null };
  const stale = ending === "stale" ? { stale_paths: ["state/old/2026-09-26.txt"], stale_count: 1 } : {};
  return buildLandedReply({ ...resting, ...stale, ...changes });
}

/** A shard a check refused after its task ran: it has no landing, and says which check and what it named. */
export function buildCheckRefusedReply(
  check: NonNullable<RunGardenerShardResult["check"]>, changes: Partial<RunGardenerShardResult> = {},
): RunGardenerShardResult {
  return buildLandedReply({ landing: null, stopped_because: "check-refused", push_try: null, commit: null, check, ...changes });
}

/** A shard that stopped before any task ran, or that a crash ended, naming the exception's type and place. */
export function buildThrownReply(
  stop: "listing-failed" | "crashed", changes: Partial<RunGardenerShardResult> = {},
): RunGardenerShardResult {
  return buildLandedReply({
    landing: null, stopped_because: stop, push_try: null, commit: null, record: null, error: "GitCommandError", where: "src/run-git.ts:80",
    finished: [], ...changes,
  });
}
