/** Does a shard's task table serve every declaration of the build, build its collection task for each run, and fail that task by name when the run names no repository? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { createShardTaskTable } from "../src/create-shard-task-table";
import { GARDENER_TASKS } from "../src/declare-gardener-tasks";
import { TaskInputError } from "../src/declare-task-errors";
import { COMMITTED_CONFIG } from "./build-committed-task-run";
import { buildDeclaration } from "./build-gardener-config";
import { buildTaskContext } from "./build-task-context";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));
const tablesFor = (env: Readonly<Record<string, string | undefined>>) => createShardTaskTable({ catalog, env, githubTimeoutMs: 5_000, signal: new AbortController().signal });

describe("the task table of a run", () => {
  test("holds the build's named tasks, its one compaction task and one collection task, which serves every collection declaration", () => {
    const table = tablesFor({});

    expect(Object.keys(table.named).sort()).toEqual(Object.keys(GARDENER_TASKS.named).sort());
    expect(Object.keys(table.shared)).toEqual(["compaction", "collection"]);
    expect(table.shared.collection).toMatchObject({ kind: "collection", ownedLedgers: [] });
  });

  test("is built for each run: the collection task of one run is not the collection task of another, and the build's own table is never changed", () => {
    const first = tablesFor({});
    const second = tablesFor({});

    expect(first.shared.collection).not.toBe(second.shared.collection);
    expect(first.named).toBe(GARDENER_TASKS.named);
    expect(Object.keys(GARDENER_TASKS.shared)).toEqual(["compaction"]);
  });

  test("builds a collection task that fails as one task, naming the variable to set, when the run's environment names no repository", async () => {
    const root = await makeCheckout();
    const context = await buildTaskContext(root, [], [], {
      policy: TaskPolicySchema.parse(buildDeclaration("collection", "active", { collection: "workflow-artifacts", dry_run: true })), owned_folders: [],
    });

    const run = tablesFor({}).shared.collection?.run;

    if (run === undefined) throw new Error("the table serves no collection task");
    await expect(run(context, recordGardenerEvents().emit)).rejects.toBeInstanceOf(TaskInputError);
    await expect(run(context, recordGardenerEvents().emit)).rejects.toThrow("GITHUB_REPOSITORY");
  });
});
