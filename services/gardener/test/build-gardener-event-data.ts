/** Which event data do the Gardener tests say, each one what a real task or shard would say and nothing a schema refuses? */
import type { GardenerEventInput } from "../src/declare-gardener-event-sink";

export const RUN_ID = "2026-10-08-18012345678";
export const RECORD = "state/raw/gardener/2026/10/08/0b6f8a52-4f0e-4c55-9a7a-3d1b2c9e7f10.parquet";

/** A compaction that packed one day, recovered one, and stopped at its ceiling. */
export function buildFinishedTask(changes: Partial<GardenerEventInput<"TaskFinished">> = {}): GardenerEventInput<"TaskFinished"> {
  return {
    severity: "info", task: "compact-visual-prunes", outcome: "ceiling", dry_run: false, seen: 4, selected: 2,
    taken: ["state/raw/visual-prunes/2026/09/20/a.parquet"], written: ["state/compact/visual-prunes/daily/2026/09/20.parquet"],
    bytes_freed: 1200, stopped_because: "ceiling", resume_from: "2026-09-21",
    recovered: [{ note: "carried-over", subject: "2026-09-20" }],
    next: "it stopped at its ceiling, and the next wake goes on from there", duration_ms: 31,
    ...changes,
  };
}

/** A task that stopped on a code defect while it worked on one day. */
export function buildFailedTask(changes: Partial<GardenerEventInput<"TaskFinished">> = {}): GardenerEventInput<"TaskFinished"> {
  return buildFinishedTask({
    severity: "error", task: "defect", outcome: "failed", taken: [], written: [], bytes_freed: 0, seen: 0, selected: 0,
    stopped_because: "failed", resume_from: "2026-09-20", fault: "raised", error: "KeyError", where: "src/run-shard.ts:302",
    recovered: [], next: "a code defect stopped it, and the log names the error", duration_ms: 4,
    ...changes,
  });
}

export function buildPlannedTask(changes: Partial<GardenerEventInput<"TaskPlanned">> = {}): GardenerEventInput<"TaskPlanned"> {
  return {
    severity: "info", task: "compact-gardener", kind: "compaction", shard: 0, run_id: RUN_ID, attempt: 1, today: "2026-10-08",
    operator_range: null, declared: {}, absent: [], ...changes,
  };
}

/** A shard of one task whose commit came to rest on main as `landing` on its last try. */
export function buildPublishedShard(
  landing: "landed" | "already-on-main" | "stale" | "lost" | "refused", changes: Partial<GardenerEventInput<"ShardPublished">> = {},
): GardenerEventInput<"ShardPublished"> {
  return {
    severity: "info", shard: 0, run_id: RUN_ID, attempt: 1, tasks: ["old-days"], failed_tasks: [], landing, push_try: 6, push_tries: 6,
    record: RECORD, max_downloaded_mb: 128, exit_code: 0, means: "every task ran and the record landed", ...changes,
  };
}
