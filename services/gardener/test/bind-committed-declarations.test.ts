/** Is the committed declaration set whole: every task a wake runs served by this build, and every ledger packed, kept and owned as promised? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { LedgerNameSchema, TRIAL_STATE_DIRNAME } from "@idhazh/common-contracts";
import type { CompactionPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS, type LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { bindGardenerTask } from "../src/bind-gardener-task";
import { bindShardTasks } from "../src/bind-shard-tasks";
import { createShardTaskTable } from "../src/create-shard-task-table";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import type { LedgerName } from "../src/declare-task-function";
import { monthsAWindowCanTouch } from "../src/measure-month-spans";
import { compactionTaskName } from "../src/name-compaction-task";
import { compactFolderOf, foldersOf, rawRootOf, stagedPathOf, STATE_DIRNAME } from "../src/name-ledger-folders";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { COMMITTED_CONFIG } from "./build-committed-task-run";

const committed = (name: string): unknown => JSON.parse(readFileSync(join(COMMITTED_CONFIG, name), "utf8"));
const catalog = parseLedgerCatalog(committed("ledgers.json"));
const { test_cases: testCases } = committed("pipeline-tests.json") as { test_cases: readonly { id: string }[] };

// What a shard serves, as the shard route builds it for a run: the retention tasks, the compaction task and the
// collection tasks built for the run's environment. Nothing in the table reads that environment until a task runs, so
// no network is touched here.
const SERVED: GardenerTaskTables = createShardTaskTable({ catalog, env: {}, githubTimeoutMs: 1, signal: new AbortController().signal });

const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);

// A declaration a wake may run: not retired, and not the history task, which runs in a job of its own.
const matrix = [...declarations.tasks].filter(([, policy]) => policy.lifecycle_status !== "retired" && policy.kind !== "history");

function unservedBy(tables: GardenerTaskTables): string[] {
  return matrix.filter(([name]) => "refusal" in bindShardTasks([name], declarations, tables, catalog)).map(([name]) => name).sort();
}

describe("the declarations a wake may run", () => {
  test("are every one served by this build's tasks, so no wake refuses a shard for a task nothing serves", () => {
    expect(unservedBy(SERVED)).toEqual([]);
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

  test("shared by a kind each serve a kind some declaration has", () => {
    for (const kind of Object.keys(SERVED.shared)) expect([...declarations.tasks.values()].some(policy => policy.kind === kind)).toBe(true);
  });

  test("pack, for each compaction declaration, a ledger the writer declares and the registry files raw and compact", () => {
    const ledgers: Readonly<Record<string, LedgerDeclaration<object>>> = LEDGER_DECLARATIONS;
    const compactions = [...declarations.tasks].flatMap(([name, policy]) => policy.kind === "compaction" ? [{ name, ledger: policy.ledger }] : []);

    expect(compactions).not.toEqual([]);
    expect(compactions.filter(({ ledger }) => ledgers[ledger] === undefined || catalog.require(ledger).grain !== "raw-and-compact")).toEqual([]);
  });
});

function compactionOf(name: string): CompactionPolicy {
  const policy = declarations.tasks.get(name);
  if (policy?.kind !== "compaction") throw new Error(`${name} is not a declared compaction`);
  return policy;
}

// Days are packed a day after they end and kept 45 days, months until their year is packed, and years 36 months.
const YEARLY_CHAIN = {
  lifecycle_status: "active", dry_run: false, compact_after_days: 1, daily_keep_days: 45,
  monthly_window: { unit: "forever" }, monthly_keep_days: 93, yearly_keep_months: 36, yearly_prune_enable: true,
} as const;

const doorLedgers = catalog.entries.filter(entry => entry.grain === "raw-and-compact").map(entry => LedgerNameSchema.parse(entry.name));

// Each trial ledger is written under one shared trial root, or under one root for each test case.
const SHARED_TRIAL_ROOT = `${STATE_DIRNAME}/${TRIAL_STATE_DIRNAME}`;
const CASE_ROOTS = testCases.map(({ id }) => `${SHARED_TRIAL_ROOT}/${id}`);
const TRIAL_ROOTS: [LedgerName, string[]][] = [
  ["host-fingerprint", [SHARED_TRIAL_ROOT]], ["item-health", CASE_ROOTS],
  ["summary-quality-evals", CASE_ROOTS], ["visual-design-attempts", CASE_ROOTS],
];

describe("the committed declarations", () => {
  test.each(doorLedgers.map(ledger => compactionTaskName(ledger, catalog)))("declare %s, which packs days, months and years and expires old years", name => {
    expect(compactionOf(name)).toMatchObject(YEARLY_CHAIN);
  });

  test.each(TRIAL_ROOTS)("pack the %s trial roots on the same chain, and refuse a prune of them", (ledger, roots) => {
    const policy = compactionOf(compactionTaskName(ledger, catalog, true));

    expect(policy).toMatchObject({ ...YEARLY_CHAIN, ledger });
    expect(policy.state_roots).toEqual(roots);
    expect(policy.prune_refusal).toBeTruthy();
  });

  test("give trials each test case's trace folder and nothing else", () => {
    const trials = declarations.tasks.get("trials");

    expect(trials?.owns).toEqual(testCases.map(({ id }) => `state/raw/traces/${TRIAL_STATE_DIRNAME}/${id}`));
    expect(trials?.reads).toEqual([]);
  });

  test("let telemetry-aggregate read every folder of the item health it summarises", () => {
    expect(declarations.tasks.get("telemetry-aggregate")?.reads).toEqual(expect.arrayContaining(compactionOf("compact-item-health").owns));
  });

  test("keep full-grain item health for exactly the month files the widest console read can open", () => {
    const { console: knobs } = committed("appearance.json") as { console: { max_window_days: number } };

    expect(declarations.tasks.get("telemetry-aggregate")).toMatchObject({
      series: { "full-grain": { unit: "months", value: monthsAWindowCanTouch(knobs.max_window_days) } },
    });
  });

  test("keep the aggregate series for ever, and never drop a month of eval rows", () => {
    expect(declarations.tasks.get("telemetry-aggregate")).toMatchObject({ series: { aggregate: { unit: "forever" } } });
    expect(compactionOf("compact-summary-quality-evals").monthly_window).toEqual({ unit: "forever" });
  });

  test("own under state/ only folders the registry builds for a ledger", () => {
    const built = new Set(catalog.entries.flatMap(entry => {
      const folders = foldersOf(entry);
      return entry.grain === "raw-and-compact" ? [rawRootOf(folders), compactFolderOf(folders)] : [stagedPathOf(folders)];
    }));
    // A trial compaction's folders are held to its roots when the set loads, and the folders of `trials` are held above.
    const stray = [...declarations.tasks]
      .filter(([name, policy]) => name !== "trials" && !(policy.kind === "compaction" && name === compactionTaskName(policy.ledger, catalog, true)))
      .flatMap(([name, policy]) => policy.owns
        .filter(folder => folder.split("/")[0] === STATE_DIRNAME && !built.has(folder))
        .map(folder => `${name} owns ${folder}`));

    expect(stray).toEqual([]);
  });

  test("rewrite history in corpus-squash alone", () => {
    expect([...declarations.tasks].filter(([, policy]) => policy.kind === "history").map(([name]) => name)).toEqual(["corpus-squash"]);
  });
});
