/** Is every declaration the matrix may run served by a task of this build, and is every task this build serves declared? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { GardenerTaskDiscoveryError, bindGardenerTask } from "../src/bind-gardener-task";
import { createShardTaskTable } from "../src/create-shard-task-table";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { COMMITTED_CONFIG } from "./build-committed-task-run";

// What a shard serves, as the shard route builds it for a run: the retention tasks, and the collection tasks built for
// the run's environment. Nothing in the table reads that environment until a task runs, so no network is touched here.
const SERVED: GardenerTaskTables = createShardTaskTable({
  catalog: parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8"))),
  env: {}, githubTimeoutMs: 1, signal: new AbortController().signal,
});

// The declarations of the committed config that no task of this build serves yet. The shard flips only when this
// list is empty, so it is data a row edits: the row that ports a task deletes the names the task serves, and the
// first test below fails on the difference, naming each name, until it does. A name added to the config that no
// task serves has to be listed here too, on purpose, and not found missing by a wake.
const UNSERVED_NOW: readonly string[] = [
  "compact-content-similarity-judge-holdout-pairs",
  "compact-content-similarity-judge-pair-verdicts",
  "compact-content-similarity-judge-threshold-history",
  "compact-council-run-records",
  "compact-counterfactual-scores",
  "compact-feed-health",
  "compact-feed-ingest-plan-discovered-articles",
  "compact-feed-ingest-plan-feed-health-state",
  "compact-feed-ingest-plan-plan-runs",
  "compact-feed-ingest-plan-rejected-articles",
  "compact-feed-ingest-plan-selected-articles",
  "compact-feed-retirements",
  "compact-gardener",
  "compact-harvest-corpus-runs",
  "compact-host-fingerprint",
  "compact-item-health",
  "compact-item-health-summary",
  "compact-live-telemetry-runs",
  "compact-model-guardrails-canary-runs",
  "compact-model-guardrails-canary-verdicts",
  "compact-pages-publications",
  "compact-published",
  "compact-run-shards",
  "compact-seen",
  "compact-story-clusters",
  "compact-story-grouping",
  "compact-summary-quality-evals",
  "compact-task-performance",
  "compact-top-stories-selected-top-stories",
  "compact-top-stories-selection-runs",
  "compact-trial-host-fingerprint",
  "compact-trial-item-health",
  "compact-trial-summary-quality-evals",
  "compact-trial-visual-design-attempts",
  "compact-visual-design-attempts",
  "compact-visual-prunes",
];

const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);

// A declaration a wake may run: not retired, and not the history task, which runs in a job of its own.
const matrix = [...declarations.tasks].filter(([, policy]) => policy.lifecycle_status !== "retired" && policy.kind !== "history");

function unservedBy(tables: GardenerTaskTables): string[] {
  return matrix.filter(([name, policy]) => {
    try {
      bindGardenerTask(name, policy.kind, tables);
      return false;
    } catch (error) {
      if (error instanceof GardenerTaskDiscoveryError) return true;
      throw error;
    }
  }).map(([name]) => name).sort();
}

describe("the declarations a wake may run", () => {
  test("are served by this build's tasks except the ones listed, which is what the shard's flip waits on", () => {
    expect(unservedBy(SERVED)).toEqual([...UNSERVED_NOW].sort());
  });

  test("are all declared, so a name left in the list after its declaration was retired or renamed is found here", () => {
    expect(UNSERVED_NOW.filter(name => !matrix.some(([declared]) => declared === name))).toEqual([]);
  });

  test("include the two GitHub collections, which the shard serves with one task built for the run", () => {
    const collections = matrix.filter(([, policy]) => policy.kind === "collection").map(([name]) => name).sort();

    expect(collections).toEqual(["workflow-artifacts", "workflow-runs"]);
    expect(new Set(collections.map(name => bindGardenerTask(name, "collection", SERVED))).size).toBe(1);
  });
});

describe("the tasks this build serves", () => {
  test("each has a declaration that is not retired, of the kind it serves, bound by the same lookup a shard uses", () => {
    for (const name of Object.keys(SERVED.named)) {
      const policy = declarations.tasks.get(name);
      if (policy === undefined) throw new Error(`${name} is served by a task and carries no declaration`);
      expect(policy.lifecycle_status).not.toBe("retired");
      expect(bindGardenerTask(name, policy.kind, SERVED).kind).toBe(policy.kind);
    }
  });

  test("none is one a list above still calls unserved, and each shared task serves a kind some declaration has", () => {
    expect(Object.keys(SERVED.named).filter(name => UNSERVED_NOW.includes(name))).toEqual([]);
    for (const kind of Object.keys(SERVED.shared)) expect([...declarations.tasks.values()].some(policy => policy.kind === kind)).toBe(true);
  });
});
