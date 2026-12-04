/** Name planner measurements by their API operation, not their implementation. */
import { PLANNER_API_PATHS } from "@idhazh/common-contracts";
import type { ExecutionIdentity } from "./feed-ingest-plan-metadata";

// The registered route and Digest job deliberately name the same operation.
export const PLANNER_TASK_NAME = PLANNER_API_PATHS.plan.slice(1);
export const PLANNER_TASK_RECEIPT = "task-performance.json";

export function plannerPipeline(job: string) {
  return job === PLANNER_TASK_NAME ? "digest" : "feed-ingest-plan";
}

export function plannerTaskWriter({ job, ...execution }: ExecutionIdentity) {
  return { ...execution, pipeline_name: plannerPipeline(job), task_name: PLANNER_TASK_NAME, shard: 0 };
}
