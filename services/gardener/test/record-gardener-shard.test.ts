/** Is the Gardener's record filed as one raw file of the wake's day, under the identity the unit ids of every record already committed derive from? */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { createUnitId } from "@idhazh/ledger-file-writer";
import { GARDENER_RUNNER_PRODUCER, recordGardenerShard } from "../src/record-gardener-shard";
import { readLedgerDoor } from "../src/read-ledger-door";
import { rowOfPass } from "../src/row-of-pass";
import { createPass } from "../src/declare-task-pass";
import type { TaskContext } from "../src/declare-task-context";
import { FileListing } from "../src/list-task-files";
import { removeCheckouts } from "./make-checkout";
import { IDENTITY, pauseGardenerFamily, plantGarden, readShardRecord } from "./build-shard-garden";
import { buildRetentionPolicy } from "./build-task-context";

afterAll(removeCheckouts);

async function rowsOf(tasks: readonly string[]) {
  const context: TaskContext = {
    repo_root: "unused", today: IDENTITY.today, policy: buildRetentionPolicy(), run_id: IDENTITY.run_id, attempt: IDENTITY.attempt, job: "run-tasks",
    shard: IDENTITY.shard, git_sha: IDENTITY.revision, owned_folders: [], listing: await FileListing.fromPaths("unused", [], { folders: [] }),
    first_ledger_year: "2026", operator_range: null, period_range: null, time_left_ms: () => null,
  };
  return tasks.map(task => rowOfPass(
    createPass({
      collection: task, since: null, until: null, ceiling: null, dry_run: true, seen: 0, selected: 0, taken: [], bytes_freed: 0,
      stopped_because: "exhausted", resume_from: null,
    }),
    { task, context, durationMs: 5, workEndedAt: "2026-09-27T00:40:00Z", coneBytes: null, downloadedBytes: null },
  ));
}

describe("the Gardener's record", () => {
  test("is one raw file of the wake's day holding a row for each task in run order, a dry run's too", async () => {
    const root = await plantGarden();
    const door = await readLedgerDoor(join(root, "config"), "gardener");

    const files = await recordGardenerShard({ repoRoot: root, door, identity: IDENTITY, rows: await rowsOf(["beta", "alpha", "gamma"]) });

    expect(files).toHaveLength(1);
    const [filed] = files;
    expect(filed?.path).toMatch(/^raw\/gardener\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/);
    const held = await readShardRecord(root, `state/${filed?.path}`);
    expect(held.map(each => each.row.task)).toEqual(["beta", "alpha", "gamma"]);
  });

  test("names the run in every row's identity and derives each unit id from the writer's name, which forks every unit if it ever changes", async () => {
    const root = await plantGarden();
    const door = await readLedgerDoor(join(root, "config"), "gardener");

    const [filed] = await recordGardenerShard({ repoRoot: root, door, identity: IDENTITY, rows: await rowsOf(["alpha"]) });
    const [held] = await readShardRecord(root, `state/${filed?.path}`);

    expect(held?.identity).toEqual({
      ledger: "gardener", covers: "2026-09-27", run_id: IDENTITY.run_id, attempt: 1, job: "run-tasks", pipeline_name: null, task_name: null, shard: 0,
      unit_id: createUnitId({
        ledger: "gardener", covers: "2026-09-27", runId: IDENTITY.run_id, job: "run-tasks", pipelineName: null, taskName: null, shard: 0,
        producer: GARDENER_RUNNER_PRODUCER,
      }),
    });
  });

  test("is not filed into a family that takes no new rows, whatever job asks, and the writer is never asked", async () => {
    const root = await plantGarden();
    await pauseGardenerFamily(root);
    const door = await readLedgerDoor(join(root, "config"), "gardener");

    const files = await recordGardenerShard({ repoRoot: root, door, identity: IDENTITY, rows: await rowsOf(["alpha"]) });

    expect(door.registryEntry.lifecycle_status).toBe("paused");
    expect(files).toEqual([]);
    expect(existsSync(join(root, "state"))).toBe(false);
  });

  test("a shard with no row files nothing", async () => {
    const root = await plantGarden();
    const door = await readLedgerDoor(join(root, "config"), "gardener");

    expect(await recordGardenerShard({ repoRoot: root, door, identity: IDENTITY, rows: [] })).toEqual([]);
    expect(existsSync(join(root, "state"))).toBe(false);
  });
});
