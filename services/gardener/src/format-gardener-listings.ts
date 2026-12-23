/** What does an operator read when they ask which tasks are declared, and how a wake would split? */
import type { GardenerPlan, TaskPolicy } from "@idhazh/common-contracts";

const windowOf = (policy: TaskPolicy): string => policy.window.unit === "forever" ? "forever" : `${policy.window.value} ${policy.window.unit}`;

/** One line a task: its status, its kind, how long it keeps, what it owns and what it reads. */
export function formatTaskListing(tasks: ReadonlyMap<string, TaskPolicy>): readonly string[] {
  if (tasks.size === 0) return ["no task is declared: config/gardener/ holds no declaration"];
  return [...tasks].map(([name, policy]) =>
    `${name}: ${policy.lifecycle_status} ${policy.kind}, keeps ${windowOf(policy)}, ${policy.dry_run ? "reports only" : "deletes"}, `
    + `owns ${policy.owns.join(", ") || "no folder"}${policy.reads.length > 0 ? `, reads ${policy.reads.join(", ")}` : ""}`);
}

/** One line a shard, naming the tasks it runs, and then the fullest shard, the first among equals. */
export function formatShardListing(plan: Pick<GardenerPlan, "shard_count" | "shards">): readonly string[] {
  const [first] = plan.shards;
  if (first === undefined) return ["this wake runs no shard: no active task is one the matrix runs"];
  const fullest = plan.shards.reduce((best, shard) => (shard.task_names.length > best.task_names.length ? shard : best), first);
  return [
    `${plan.shard_count} shards`,
    ...plan.shards.map(shard => `  shard ${shard.index}: ${shard.task_names.join(", ")}`),
    `fullest: shard ${fullest.index}, with ${fullest.task_names.length} tasks`,
  ];
}
