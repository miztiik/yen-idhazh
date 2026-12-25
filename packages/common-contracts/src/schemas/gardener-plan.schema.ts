/** Which shard runs which Gardener tasks at a wake, and does the plan agree with itself? */
import { z } from "zod";
import { SlugSchema, reject } from "./primitives";

export const GARDENER_PLAN_VERSION = "2026-12-21" as const;

// The workflow reads this plan through `fromJSON`, so its key names and the shape of an empty wake are
// wire format: `any_active_task`, `shard_count` and `matrix.include[].{shard, task_names}` are read by name.
// An empty wake is a shape, not an absence, so every wake carries the same keys:
// {"any_active_task":false,"matrix":{"include":[]},"shard_count":0,"shards":[]}
const taskNames = z.array(SlugSchema).min(1);

export const ShardPlanSchema = z.strictObject({
  index: z.int().min(0).describe("Which shard, counted from 0."),
  task_names: taskNames.describe("The tasks this shard runs, in sorted order. Never none."),
});
export type ShardPlan = z.infer<typeof ShardPlanSchema>;

export const MatrixLegSchema = z.strictObject({
  shard: z.int().min(0).describe("Which shard this job runs."),
  task_names: taskNames.describe("The tasks this shard runs, in sorted order; the job's name lists them."),
}).superRefine((leg, ctx) => {
  // One deal always gives one job name, so the names are in sorted order.
  if (leg.task_names.some((name, index) => index > 0 && name < leg.task_names[index - 1]!)) {
    reject(ctx, "a leg lists its task_names in sorted order", ["task_names"]);
  }
});
export type MatrixLeg = z.infer<typeof MatrixLegSchema>;

export const MatrixSchema = z.strictObject({
  include: z.array(MatrixLegSchema).describe("One leg per shard, in shard order."),
});
export type Matrix = z.infer<typeof MatrixSchema>;

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((name, index) => name === right[index]);
}

export const GardenerPlanSchema = z.strictObject({
  any_active_task: z.boolean().describe("True exactly when a shard is listed; the history task runs in a job of its own and is never counted."),
  shard_count: z.int().min(0).describe("How many shards this wake runs. 0 is none."),
  shards: z.array(ShardPlanSchema).describe("Every shard, in index order."),
  matrix: MatrixSchema.describe("The same shards, in the shape a workflow matrix reads."),
}).superRefine((plan, ctx) => {
  // The count, the shards and the matrix are one answer said three ways, so they must agree.
  if (plan.shard_count !== plan.shards.length) {
    reject(ctx, `shard_count is ${plan.shard_count} and ${plan.shards.length} shards are listed`, ["shard_count"]);
  }
  if (plan.any_active_task !== (plan.shards.length > 0)) {
    reject(ctx, "any_active_task is true exactly when a shard is listed", ["any_active_task"]);
  }
  plan.shards.forEach((shard, position) => {
    if (shard.index !== position) reject(ctx, "shards are numbered from 0 in order, with no gap", ["shards", position, "index"]);
  });
  const legs = plan.matrix.include;
  if (legs.length !== plan.shards.length) {
    reject(ctx, "the matrix has one leg per shard, in shard order", ["matrix", "include"]);
  } else {
    legs.forEach((leg, position) => {
      const shard = plan.shards[position]!;
      if (leg.shard !== shard.index) {
        reject(ctx, "the matrix has one leg per shard, in shard order", ["matrix", "include", position, "shard"]);
      }
      if (!sameNames(leg.task_names, shard.task_names)) {
        reject(ctx, "each leg names the tasks its shard runs and no others, so a job's name says what that job ran", ["matrix", "include", position, "task_names"]);
      }
    });
  }
  const named = plan.shards.flatMap(shard => shard.task_names);
  if (new Set(named).size !== named.length) {
    reject(ctx, "a task runs in one shard of a wake, never two", ["shards"]);
  }
}).meta({
  version: GARDENER_PLAN_VERSION,
  readCompatibility: "current_only; the plan job writes it and the matrix jobs of the same run read it",
  changelog: [{
    version: GARDENER_PLAN_VERSION,
    change: "Declare the native Gardener plan.",
    why: "The plan job hands each run job its shard through one declared shape.",
  }],
});
export type GardenerPlan = z.infer<typeof GardenerPlanSchema>;
