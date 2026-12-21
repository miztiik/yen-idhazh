/** Does a wake split its active tasks into shards the same way every time, with none empty and history never in the matrix? */
import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { GardenerPlanSchema } from "@idhazh/common-contracts";
import { chooseDispatchedTasks, TELEMETRY_PROOF_TASKS } from "../src/choose-dispatched-tasks";
import { GardenerDispatchRefusal } from "../src/declare-gardener-refusals";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import type { GardenerDispatch } from "../src/read-gardener-dispatch";
import { buildDeclaration, buildGarden } from "./build-gardener-config";

const SCHEDULED: GardenerDispatch = { event: "schedule", telemetry_proof: false, force: false };
const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const RUNNING = ["compact-feed-health", "compact-gardener", "seen", "telemetry-aggregate", "traces", "trials", "workflow-artifacts"];

const buildProofDispatch = (force = false): GardenerDispatch => ({ event: "workflow_dispatch", telemetry_proof: true, force });
const listTaskNames = (shards: readonly { task_names: readonly string[] }[]) => shards.map(shard => [...shard.task_names]);

// Ten declarations, every status and every kind, so each rule is tested against the cases it must leave
// out as well as the ones it takes: seven run, and a retired task, a paused task and the history task do not.
function buildTheGarden(shards = 5) {
  return buildGarden(shards, {
    "compact-feed-health": buildDeclaration("compaction"),
    "compact-gardener": buildDeclaration("compaction"),
    "day-validations": buildDeclaration("retention", "retired"),
    history: buildDeclaration("history"),
    "host-fingerprint": buildDeclaration("retention", "paused"),
    seen: buildDeclaration("retention"),
    "telemetry-aggregate": buildDeclaration("retention"),
    traces: buildDeclaration("retention"),
    trials: buildDeclaration("retention"),
    "workflow-artifacts": buildDeclaration("collection"),
  });
}

describe("the shards of a wake", () => {
  test("the matrix runs every active task but history, each in one shard", () => {
    const { plan, history_allowed } = planGardenerShards(buildTheGarden(), SCHEDULED);
    const running = plan.shards.flatMap(shard => shard.task_names);

    expect(new Set(running)).toEqual(new Set(RUNNING));
    expect(running).toHaveLength(new Set(running).size);
    expect(running).not.toContain("history");
    expect(history_allowed).toBe(true);
  });

  test("every shard count a wake can run is a partition of its tasks: none empty, each task once", () => {
    for (let shards = 1; shards <= RUNNING.length + 1; shards += 1) {
      const { plan } = planGardenerShards(buildTheGarden(shards), SCHEDULED);

      expect(plan.shard_count).toBe(Math.min(shards, RUNNING.length));
      expect(plan.shards.every(shard => shard.task_names.length > 0)).toBe(true);
      expect(plan.shards.flatMap(shard => shard.task_names).sort()).toEqual(RUNNING);
      expect(plan.matrix.include.map(leg => leg.shard)).toEqual(plan.shards.map(shard => shard.index));
    }
  });

  test("the split is round-robin over sorted names: seven tasks into five shards", () => {
    const { plan } = planGardenerShards(buildTheGarden(), SCHEDULED);

    expect(plan.shard_count).toBe(5);
    expect(listTaskNames(plan.shards)).toEqual([
      ["compact-feed-health", "trials"],
      ["compact-gardener", "workflow-artifacts"],
      ["seen"],
      ["telemetry-aggregate"],
      ["traces"],
    ]);
    expect(plan.matrix.include.map(leg => leg.shard)).toEqual([0, 1, 2, 3, 4]);
    expect(listTaskNames(plan.matrix.include)).toEqual(listTaskNames(plan.shards));
  });

  test("fewer tasks than shards is one shard a task, and never an empty shard", () => {
    const { plan } = planGardenerShards(buildGarden(5, {
      "compact-gardener": buildDeclaration("compaction"), "old-days": buildDeclaration("retention"), rehearsal: buildDeclaration("retention"),
    }), SCHEDULED);

    expect(plan.shard_count).toBe(3);
    expect(plan.shards.every(shard => shard.task_names.length === 1)).toBe(true);
  });

  test("names sort by code point, so a dash sorts before a digit and a digit before a letter", () => {
    const { plan } = planGardenerShards(buildGarden(1, {
      ab: buildDeclaration("retention"), a1: buildDeclaration("retention"), "a-b": buildDeclaration("retention"),
    }), SCHEDULED);

    expect(listTaskNames(plan.shards)).toEqual([["a-b", "a1", "ab"]]);
  });

  test("a wake with no task for the matrix plans no shard", () => {
    const { plan } = planGardenerShards(buildGarden(5, {
      history: buildDeclaration("history"), paused: buildDeclaration("retention", "paused"),
    }), SCHEDULED);

    expect(plan).toEqual({ any_active_task: false, shard_count: 0, shards: [], matrix: { include: [] } });
  });

  test("the plan agrees with itself under its own contract", () => {
    const { plan } = planGardenerShards(buildTheGarden(3), SCHEDULED);

    expect(GardenerPlanSchema.parse(plan)).toEqual(plan);
    expect(plan.shard_count).toBe(3);
  });
});

describe("a manual dispatch", () => {
  test("a telemetry proof runs only the two proof ledgers' compactions and never history", () => {
    const garden = buildGarden(5, {
      "compact-feed-health": buildDeclaration("compaction"),
      "compact-host-fingerprint": buildDeclaration("compaction"),
      "compact-task-performance": buildDeclaration("compaction"),
      "corpus-squash": buildDeclaration("history"),
      traces: buildDeclaration("retention"),
    });

    const { plan, history_allowed } = planGardenerShards(garden, buildProofDispatch());

    expect(listTaskNames(plan.matrix.include)).toEqual([["compact-host-fingerprint"], ["compact-task-performance"]]);
    expect(history_allowed).toBe(false);
  });

  test("a proof does not admit a task of the right name and the wrong kind, or one that is not active", () => {
    const wrongKind = planGardenerShards(buildGarden(5, {
      "compact-host-fingerprint": buildDeclaration("retention"),
    }), buildProofDispatch());
    const paused = planGardenerShards(buildGarden(5, {
      "compact-host-fingerprint": buildDeclaration("compaction", "paused"),
      "compact-task-performance": buildDeclaration("compaction"),
    }), buildProofDispatch());

    expect(wrongKind.plan.matrix).toEqual({ include: [] });
    expect(wrongKind.history_allowed).toBe(false);
    expect(listTaskNames(paused.plan.shards)).toEqual([["compact-task-performance"]]);
  });

  test("a dispatch without a proof narrows nothing, forced or not, and lets history run", () => {
    for (const force of [false, true]) {
      const { plan, history_allowed } = planGardenerShards(buildTheGarden(), { event: "workflow_dispatch", telemetry_proof: false, force });

      expect(plan.shards.flatMap(shard => shard.task_names)).toHaveLength(RUNNING.length);
      expect(history_allowed).toBe(true);
    }
  });

  test("a proof beside a force is refused before any declaration is read", () => {
    expect(() => chooseDispatchedTasks(buildProofDispatch(true))).toThrow(GardenerDispatchRefusal);
    expect(() => chooseDispatchedTasks(buildProofDispatch(true))).toThrow("telemetry_proof cannot be combined with force");
    expect(() => planGardenerShards(buildTheGarden(), buildProofDispatch(true))).toThrow("telemetry_proof cannot be combined with force");
  });

  test("an event that is not a manual dispatch never narrows, whatever its flags say", () => {
    expect(chooseDispatchedTasks({ event: "schedule", telemetry_proof: true, force: true })).toBeNull();
    expect(chooseDispatchedTasks(buildProofDispatch())).toBe(TELEMETRY_PROOF_TASKS);
  });
});

describe("the committed config", () => {
  test("plans without refusal: every active task but history runs in one non-empty shard", async () => {
    const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);
    const expected = [...declarations.tasks]
      .filter(([, policy]) => policy.lifecycle_status === "active" && policy.kind !== "history")
      .map(([name]) => name)
      .sort();

    const { plan, history_allowed } = planGardenerShards(declarations, SCHEDULED);

    expect(plan.shards.flatMap(shard => shard.task_names).sort()).toEqual(expected);
    expect(plan.shard_count).toBe(Math.min(declarations.config.shards, expected.length));
    expect(plan.shards.every(shard => shard.task_names.length > 0)).toBe(true);
    expect(history_allowed).toBe(true);
  });

  test("names both proof ledgers' tasks as compaction tasks, so a proof dispatch has something to run", async () => {
    const { tasks } = await readGardenerDeclarations(COMMITTED_CONFIG);

    for (const name of TELEMETRY_PROOF_TASKS) expect(tasks.get(name)?.kind).toBe("compaction");
  });
});
