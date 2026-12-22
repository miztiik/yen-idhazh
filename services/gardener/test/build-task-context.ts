/** Which task context do the Gardener's task tests hand a task, and which policies and listings stand behind it? */
import { TaskPolicySchema } from "@idhazh/common-contracts";
import type { TaskPolicy } from "@idhazh/common-contracts";
import type { TaskContext } from "../src/declare-task-context";
import { FileListing } from "../src/list-task-files";
import { buildDeclaration } from "./build-gardener-config";

/** A retention declaration read through the real contract, with these keys changed. */
export function buildRetentionPolicy(changes: Record<string, unknown> = {}): TaskPolicy {
  return TaskPolicySchema.parse(buildDeclaration("retention", "active", changes));
}

/**
 * A context for a task that owns `folders` of the checkout `root`, whose listing was read off the disk for these
 * named period paths. Anything a test cares about is changed through `changes`.
 */
export async function buildTaskContext(
  root: string, folders: string[], periodPaths: string[], changes: Partial<TaskContext> = {},
): Promise<TaskContext> {
  return {
    repo_root: root, today: "2026-09-27", policy: buildRetentionPolicy({ owns: folders }), run_id: "2026-09-27-18012345678", attempt: 1,
    job: "run-tasks", shard: 0, git_sha: "d".repeat(40), owned_folders: folders, listing: await FileListing.fromDisk(root, folders, { paths: periodPaths }),
    first_ledger_year: "2026", operator_range: null, period_range: null, time_left_ms: () => null, ...changes,
  };
}
