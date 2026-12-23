/** What does a shard's own check refuse, in the words an operator reads? */
import { posix } from "node:path";
import type { ShardCheck } from "./declare-shard-run";

export function nameShardRefusal(check: ShardCheck): string {
  switch (check.id) {
    case "task-not-served":
      return `no task in this build serves config/gardener/${check.task}.json as it is declared. Nothing ran`;
    case "path-not-owned":
    case "path-malformed":
      return `${check.task} touched ${check.path ?? "a path that is not a repository path"}, which it does not own. Nothing is staged: `
        + "a task that reaches outside what it owns could be deleting another task's files";
    case "append-outside-day":
      return `${check.task} filed ${check.path}, which is not a report of a ledger it appends to under today's day. Nothing is staged`;
    case "record-not-filed":
      return "the shard's rows were not filed as one record. A write that landed nothing means the gardener family is paused "
        + "or retired, and the gardener cannot record a wake into a family that takes no new rows";
    case "record-misplaced":
      return `the record went to ${posix.basename(check.path ?? "")}, outside the gardener's own raw ledger`;
  }
}
