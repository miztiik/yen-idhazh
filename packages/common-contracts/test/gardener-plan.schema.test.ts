/** Does a Gardener plan hold together as one answer said three ways, and keep the keys the workflow reads? */
import { expect, test } from "bun:test";
import type { z } from "zod";
import { GardenerPlanSchema, MatrixLegSchema, ShardPlanSchema } from "../src/index";

type Issue = { code: string; path: PropertyKey[] };
function issuesOf(schema: z.ZodType, value: unknown): Issue[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ code, path }) => ({ code, path }));
}

const leg = (shard: number, ...task_names: string[]) => ({ shard, task_names });
const plan = {
  any_active_task: true,
  shard_count: 2,
  shards: [{ index: 0, task_names: ["seen"] }, { index: 1, task_names: ["traces"] }],
  matrix: { include: [leg(0, "seen"), leg(1, "traces")] },
};

test("a plan that agrees with itself loads and keeps exactly the keys the workflow reads", () => {
  const parsed = GardenerPlanSchema.parse(plan);
  expect(parsed).toEqual(plan);
  expect(Object.keys(parsed).sort()).toEqual(["any_active_task", "matrix", "shard_count", "shards"]);
  expect(Object.keys(parsed.matrix)).toEqual(["include"]);
  expect(Object.keys(parsed.matrix.include[0]!).sort()).toEqual(["shard", "task_names"]);
});

test("an empty wake is one line of the same four keys, not an absence", () => {
  const empty = '{"any_active_task":false,"matrix":{"include":[]},"shard_count":0,"shards":[]}';
  expect(GardenerPlanSchema.parse(JSON.parse(empty))).toEqual({
    any_active_task: false, shard_count: 0, shards: [], matrix: { include: [] },
  });
  expect(issuesOf(GardenerPlanSchema, { ...plan, any_active_task: true, shard_count: 0, shards: [], matrix: { include: [] } }))
    .toEqual([{ code: "custom", path: ["any_active_task"] }]);
});

test("the shard count is the number of shards listed", () => {
  expect(issuesOf(GardenerPlanSchema, { ...plan, shard_count: 3 })).toEqual([{ code: "custom", path: ["shard_count"] }]);
});

test("any_active_task is true exactly when a shard is listed", () => {
  expect(issuesOf(GardenerPlanSchema, { ...plan, any_active_task: false })).toEqual([{ code: "custom", path: ["any_active_task"] }]);
});

test("shards are numbered from 0 in order with no gap", () => {
  const gap = [{ index: 0, task_names: ["seen"] }, { index: 2, task_names: ["traces"] }];
  const matrix = { include: [leg(0, "seen"), leg(2, "traces")] };
  expect(issuesOf(GardenerPlanSchema, { ...plan, shards: gap, matrix })).toEqual([{ code: "custom", path: ["shards", 1, "index"] }]);
  const reversed = [{ index: 1, task_names: ["traces"] }, { index: 0, task_names: ["seen"] }];
  expect(issuesOf(GardenerPlanSchema, { ...plan, shards: reversed, matrix: { include: [leg(1, "traces"), leg(0, "seen")] } }).length).toBe(2);
});

test("the matrix has one leg per shard, in shard order", () => {
  expect(issuesOf(GardenerPlanSchema, { ...plan, matrix: { include: [leg(0, "seen")] } }))
    .toEqual([{ code: "custom", path: ["matrix", "include"] }]);
  expect(issuesOf(GardenerPlanSchema, { ...plan, matrix: { include: [leg(1, "traces"), leg(0, "seen")] } }).map(issue => issue.path))
    .toContainEqual(["matrix", "include", 0, "shard"]);
});

test("each leg names the tasks its shard runs and no others", () => {
  expect(issuesOf(GardenerPlanSchema, { ...plan, matrix: { include: [leg(0, "seen"), leg(1, "seen")] } }))
    .toEqual([{ code: "custom", path: ["matrix", "include", 1, "task_names"] }]);
  expect(issuesOf(GardenerPlanSchema, { ...plan, matrix: { include: [leg(0, "seen", "traces"), leg(1, "traces")] } }))
    .toEqual([{ code: "custom", path: ["matrix", "include", 0, "task_names"] }]);
});

test("a task runs in one shard of a wake, never two", () => {
  const twice = [{ index: 0, task_names: ["seen"] }, { index: 1, task_names: ["seen"] }];
  expect(issuesOf(GardenerPlanSchema, { ...plan, shards: twice, matrix: { include: [leg(0, "seen"), leg(1, "seen")] } }))
    .toEqual([{ code: "custom", path: ["shards"] }]);
});

test("a shard and a leg run at least one task, and a leg lists its tasks in sorted order", () => {
  expect(ShardPlanSchema.safeParse({ index: 0, task_names: [] }).success).toBe(false);
  expect(issuesOf(MatrixLegSchema, leg(0))).toEqual([{ code: "too_small", path: ["task_names"] }]);
  expect(issuesOf(MatrixLegSchema, leg(0, "seen", "traces"))).toEqual([]);
  expect(issuesOf(MatrixLegSchema, leg(0, "traces", "seen"))).toEqual([{ code: "custom", path: ["task_names"] }]);
  expect(issuesOf(GardenerPlanSchema, { ...plan, shard_count: 1, shards: [{ index: 0, task_names: [] }], matrix: { include: [leg(0)] } }).length)
    .toBeGreaterThan(0);
});

test("a task name is a slug, indexes are whole numbers from zero, and unknown keys are refused", () => {
  const shard = (patch: object) => ({ ...plan, shard_count: 1, shards: [{ index: 0, task_names: ["seen"], ...patch }], matrix: { include: [leg(0, "seen")] } });
  expect(issuesOf(GardenerPlanSchema, shard({ task_names: ["Seen"] })).length).toBeGreaterThan(0);
  expect(issuesOf(GardenerPlanSchema, shard({ index: -1 })).map(issue => issue.path)).toContainEqual(["shards", 0, "index"]);
  expect(issuesOf(GardenerPlanSchema, shard({ spare: 1 }))).toEqual([{ code: "unrecognized_keys", path: ["shards", 0] }]);
  expect(issuesOf(GardenerPlanSchema, { ...plan, history_allowed: true })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});
