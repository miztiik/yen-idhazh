/** Does a shard's commit get only the folders its tasks' declarations permit, and never a folder a task's result names? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { decideShardClaims } from "../src/decide-shard-claims";
import type { ShardTask } from "../src/decide-shard-claims";
import { TaskInputError } from "../src/declare-task-errors";
import { TRACES_TASK } from "../src/run-traces-retention";
import { VISUAL_PRUNE_TASK } from "../src/run-visual-prune";
import { COMMITTED_CONFIG, committedPolicy } from "./build-committed-task-run";

const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));
// The two real retention tasks, each with its committed declaration and the ledgers its own function says it owns. The
// first owns a ledger's whole folder; the second owns a folder outside `state/` and appends reports to a ledger.
const traces: ShardTask = { name: TRACES_TASK.name, policy: committedPolicy("traces"), ownedLedgers: TRACES_TASK.ownedLedgers };
const visualPrune: ShardTask = { name: VISUAL_PRUNE_TASK.name, policy: committedPolicy("visual-prune"), ownedLedgers: VISUAL_PRUNE_TASK.ownedLedgers };

describe("the folders a shard's commit may change", () => {
  test("are, for a task that owns a ledger, its folder to write into and delete from, and the Gardener's own record folder to write into", () => {
    expect(decideShardClaims([traces], catalog)).toEqual({ write: ["state/raw/gardener", "state/traces"], delete: ["state/traces"] });
  });

  test("hold the raw folder of a ledger a task appends to for writes and never for deletions, beside each task's own folders in path order", () => {
    expect(decideShardClaims([traces, visualPrune], catalog)).toEqual({
      write: ["frontend/public/digest", "state/raw/gardener", "state/raw/visual-prunes", "state/traces"],
      delete: ["frontend/public/digest", "state/traces"],
    });
  });

  test("name a folder once, however many tasks of the shard own it", () => {
    expect(decideShardClaims([traces, traces], catalog)).toEqual(decideShardClaims([traces], catalog));
  });

  test.each(["state", "state/raw", "state/compact"])("are refused for a task that claims the blanket root %s, which would let one declaration delete another task's ledger", root => {
    const greedy: ShardTask = { ...traces, policy: committedPolicy("traces", { owns: [root] }) };

    expect(() => decideShardClaims([greedy], catalog)).toThrow(TaskInputError);
  });

  test("are refused for a task whose folder is not one its declared ledgers own", () => {
    const stray: ShardTask = { ...traces, policy: committedPolicy("traces", { owns: ["state/other"] }) };

    expect(() => decideShardClaims([stray], catalog)).toThrow(TaskInputError);
  });
});
