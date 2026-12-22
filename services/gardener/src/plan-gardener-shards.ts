/** Which shard runs which task at this wake, and may the history job run after them? */
import { GardenerPlanSchema } from "@idhazh/common-contracts";
import type { GardenerPlan, TaskPolicy } from "@idhazh/common-contracts";
import { chooseDispatchedTasks } from "./choose-dispatched-tasks";
import type { GardenerDeclarations } from "./read-gardener-declarations";
import type { GardenerDispatch } from "./read-gardener-dispatch";

export type GardenerPlanning = {
  readonly plan: GardenerPlan;
  // False when a dispatch narrowed the matrix: a telemetry proof never runs history.
  readonly history_allowed: boolean;
};

// The history task has a job of its own, so the matrix never runs it.
function runsInTheMatrix(policy: TaskPolicy): boolean {
  return policy.lifecycle_status === "active" && policy.kind !== "history";
}

/**
 * Deal the matrix's tasks round-robin over their sorted names into the smaller of `shards` and the number
 * of tasks, so the same declarations always give the same shards, no shard is empty and every task is in
 * exactly one. How much work a task holds is not read: one owned folder can hold one file or ten thousand.
 */
export function planGardenerShards(declarations: GardenerDeclarations, dispatch: GardenerDispatch): GardenerPlanning {
  const allowed = chooseDispatchedTasks(dispatch);
  const names = [...declarations.tasks]
    .filter(([name, policy]) => runsInTheMatrix(policy)
      && (allowed === null || (allowed.has(name) && policy.kind === "compaction")))
    .map(([name]) => name)
    .sort();
  const count = Math.min(declarations.config.shards, names.length);
  const shards = Array.from({ length: count }, (_, index) => ({
    index,
    task_names: names.filter((_name, position) => position % count === index),
  }));
  const plan = GardenerPlanSchema.parse({
    any_active_task: shards.length > 0,
    shard_count: count,
    shards,
    matrix: { include: shards.map(shard => ({ shard: shard.index, task_names: shard.task_names })) },
  });
  return { plan, history_allowed: allowed === null };
}
