/** Does a plan print as the exact four step-output lines and the one line the workflow and its readers expect? */
import { describe, expect, test } from "bun:test";
import { GardenerPlanSchema } from "@idhazh/common-contracts";
import { formatGardenerPlanOutputs, formatGardenerPlanPayload } from "../src/format-gardener-plan-outputs";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { buildDeclaration, buildGarden } from "./build-gardener-config";

// Both literals below were printed by the Python planner for these seven tasks in five shards.
const SEVEN_TASKS = {
  "compact-feed-health": buildDeclaration("compaction"),
  "compact-gardener": buildDeclaration("compaction"),
  seen: buildDeclaration("retention"),
  "telemetry-aggregate": buildDeclaration("retention"),
  traces: buildDeclaration("retention"),
  trials: buildDeclaration("retention"),
  "workflow-artifacts": buildDeclaration("collection"),
};
const MATRIX = '{"include":[{"shard":0,"task_names":["compact-feed-health","trials"]},'
  + '{"shard":1,"task_names":["compact-gardener","workflow-artifacts"]},{"shard":2,"task_names":["seen"]},'
  + '{"shard":3,"task_names":["telemetry-aggregate"]},{"shard":4,"task_names":["traces"]}]}';
const SHARDS = '[{"index":0,"task_names":["compact-feed-health","trials"]},'
  + '{"index":1,"task_names":["compact-gardener","workflow-artifacts"]},{"index":2,"task_names":["seen"]},'
  + '{"index":3,"task_names":["telemetry-aggregate"]},{"index":4,"task_names":["traces"]}]';
const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false };

describe("a plan with tasks", () => {
  const { plan } = planGardenerShards(buildGarden(5, SEVEN_TASKS), SCHEDULED);

  test("is one line: compact, with every object's keys in sorted order", () => {
    expect(formatGardenerPlanPayload(plan)).toBe(
      `{"any_active_task":true,"matrix":${MATRIX},"shard_count":5,"shards":${SHARDS}}`,
    );
  });

  test("gives the four step outputs in the order the workflow reads them", () => {
    expect(formatGardenerPlanOutputs(plan, true)).toEqual([
      "any_active_task=true", "shard_count=5", `matrix=${MATRIX}`, "history_allowed=true",
    ]);
    expect(formatGardenerPlanOutputs(plan, false).at(-1)).toBe("history_allowed=false");
  });

  test("survives its own contract: the line parses back to the plan it came from", () => {
    const reread = GardenerPlanSchema.parse(JSON.parse(formatGardenerPlanPayload(plan)));

    expect(reread).toEqual(plan);
    expect(formatGardenerPlanPayload(reread)).toBe(formatGardenerPlanPayload(plan));
  });
});

describe("a wake with nothing for the matrix", () => {
  const { plan } = planGardenerShards(buildGarden(5, { history: buildDeclaration("history") }), SCHEDULED);

  test("is the empty shape on one line, so a workflow reads the same keys every wake", () => {
    expect(formatGardenerPlanPayload(plan)).toBe('{"any_active_task":false,"matrix":{"include":[]},"shard_count":0,"shards":[]}');
  });

  test("still prints all four step outputs", () => {
    expect(formatGardenerPlanOutputs(plan, true)).toEqual([
      "any_active_task=false", "shard_count=0", 'matrix={"include":[]}', "history_allowed=true",
    ]);
  });
});
