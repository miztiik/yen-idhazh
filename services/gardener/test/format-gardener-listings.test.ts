/** Do the two listings say each task and each shard the way Python's command says them, the empty ones included? */
import { describe, expect, test } from "bun:test";
import { formatShardListing, formatTaskListing } from "../src/format-gardener-listings";
import { planWholeWake } from "../src/choose-operator-tasks";
import { buildDeclaration, buildGarden } from "./build-gardener-config";

const GARDEN = buildGarden(2, {
  "compact-gardener": buildDeclaration("compaction", "active", { reads: ["state/raw/traces"] }),
  "old-runs": buildDeclaration("collection", "paused"),
});

describe("the task listing", () => {
  test("says each task's status, kind, window, what it does, what it owns and what it reads", () => {
    expect(formatTaskListing(GARDEN.tasks)).toEqual([
      "compact-gardener: active compaction, keeps forever, deletes, owns state/raw/gardener, state/compact/gardener, reads state/raw/traces",
      "old-runs: paused collection, keeps 30 days, reports only, owns no folder",
    ]);
  });

  test("says so when no task is declared", () => {
    expect(formatTaskListing(new Map())).toEqual(["no task is declared: config/gardener/ holds no declaration"]);
  });
});

describe("the shard listing", () => {
  test("says each shard's tasks, then the fullest shard, the first among equals", () => {
    expect(formatShardListing({ shard_count: 2, shards: [{ index: 0, task_names: ["a"] }, { index: 1, task_names: ["b"] }] })).toEqual([
      "2 shards", "  shard 0: a", "  shard 1: b", "fullest: shard 0, with 1 tasks",
    ]);
  });

  test("says so when the wake runs no shard", () => {
    const paused = buildGarden(2, { "old-runs": buildDeclaration("collection", "paused") });

    expect(formatShardListing(planWholeWake(paused))).toEqual(["this wake runs no shard: no active task is one the matrix runs"]);
  });
});
