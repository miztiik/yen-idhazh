/** What does the shard's last event say, once the route has answered: the reply's own words, the wake's identity and the exit code it earned? */
import type { GardenerEventInput } from "./declare-gardener-event-sink";
import type { RunGardenerShardResult } from "./declare-run-gardener-shard";
import { SHARD_EXIT_MEANS, exitCodeOf, severityOf } from "./declare-shard-exit";

/** The wake and run a shard belongs to: what the owner read from the runner, and the reply cannot know. */
export type ShardWake = Readonly<{ run_id: string; attempt: number }>;

/**
 * The data of `gardener_shard_published` for a shard that answered. Every field is the reply's own, the wake's
 * identity, or a word the exit table gives, so the event holds no text a file or an exception said.
 */
export function createShardPublishedData(reply: RunGardenerShardResult, wake: ShardWake): GardenerEventInput<"ShardPublished"> {
  const exit_code = exitCodeOf(reply);
  return {
    severity: severityOf(reply, exit_code),
    shard: reply.shard,
    run_id: wake.run_id,
    attempt: wake.attempt,
    tasks: reply.tasks,
    failed_tasks: reply.finished.filter(each => each.outcome === "failed").map(each => each.task),
    landing: reply.landing,
    stopped_because: reply.stopped_because,
    push_try: reply.push_try,
    push_tries: reply.push_tries,
    record: reply.record,
    stale_paths: reply.stale_paths,
    stale_count: reply.stale_count,
    downloaded_bytes: reply.downloaded_bytes,
    over_budget: reply.over_budget,
    max_downloaded_mb: reply.max_downloaded_mb,
    exit_code,
    means: SHARD_EXIT_MEANS[exit_code],
    error: reply.error,
    where: reply.where,
  };
}
