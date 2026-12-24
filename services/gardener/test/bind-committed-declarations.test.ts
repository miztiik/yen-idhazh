/** Is every committed declaration served by a task of this build, and do they bound every ledger the registry files? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { LedgerNameSchema, TRIAL_STATE_DIRNAME, type CompactionPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { LEDGER_DECLARATIONS, type LedgerDeclaration } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { bindGardenerTask } from "../src/bind-gardener-task";
import { bindShardTasks } from "../src/bind-shard-tasks";
import { createShardTaskTable } from "../src/create-shard-task-table";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import { compactionTaskName } from "../src/name-compaction-task";
import { compactFolderOf, foldersOf, rawRootOf, STATE_DIRNAME } from "../src/name-ledger-folders";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { COMMITTED_CONFIG } from "./build-committed-task-run";

const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));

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

// The registry folders of the ledgers no compaction packs and of the ledgers one does.
const registryFolders = new Set(catalog.entries.flatMap(entry => entry.grain === "raw-and-compact"
  ? [rawRootOf(foldersOf(entry)), compactFolderOf(foldersOf(entry))] : [`${STATE_DIRNAME}/${entry.prefix}`]));
const testCaseIds = z.object({ test_cases: z.array(z.object({ id: z.string() })).min(1) })
  .parse(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "pipeline-tests.json"), "utf8"))).test_cases.map(testCase => testCase.id);
const trialRoot = `${STATE_DIRNAME}/${TRIAL_STATE_DIRNAME}`;

function compactionAt(name: string): CompactionPolicy {
  const policy = declarations.tasks.get(name);
  if (policy?.kind !== "compaction") throw new Error(`${name} is not a committed compaction`);
  return policy;
}

// Finished days are packed, months are kept until their year is packed, and years expire.
function yearlyChainOf(name: string): unknown {
  const policy = compactionAt(name);
  return {
    name, lifecycle: policy.lifecycle_status, dryRun: policy.dry_run, months: policy.monthly_window.unit,
    packsYears: policy.monthly_keep_days !== null, expiresYears: policy.yearly_keep_months !== null && policy.yearly_prune_enable,
  };
}
const yearlyChain = (name: string): unknown =>
  ({ name, lifecycle: "active", dryRun: false, months: "forever", packsYears: true, expiresYears: true });

describe("what the committed declarations keep bounded", () => {
  test("every ledger the registry files raw and compact is packed through yearly expiry", () => {
    const packed = catalog.entries.filter(entry => entry.grain === "raw-and-compact")
      .map(entry => compactionTaskName(LedgerNameSchema.parse(entry.name), catalog));

    expect(packed).not.toEqual([]);
    expect(packed.map(yearlyChainOf)).toEqual(packed.map(yearlyChain));
  });

  test("every trial compaction packs through yearly expiry, only under its declared roots, and refuses a hand prune", () => {
    const caseRoots = testCaseIds.map(id => `${trialRoot}/${id}`);
    const roots = [
      ["host-fingerprint", [trialRoot]], ["item-health", caseRoots], ["summary-quality-evals", caseRoots], ["visual-design-attempts", caseRoots],
    ] as const;
    for (const [ledger, expected] of roots) {
      const name = compactionTaskName(ledger, catalog, true);
      expect(yearlyChainOf(name)).toEqual(yearlyChain(name));
      expect(compactionAt(name).state_roots).toEqual([...expected]);
      expect(compactionAt(name).prune_refusal).not.toBeNull();
    }
  });

  test("a ledger the console reads only as packed files is packed the day after it ends", () => {
    for (const ledger of ["item-health", "host-fingerprint", "summary-quality-evals", "feed-health"] as const) {
      expect(compactionAt(compactionTaskName(ledger, catalog)).compact_after_days).toBe(1);
    }
  });

  test("the census summary reads every folder of the census it summarises and keeps its summaries forever", () => {
    const census = compactionAt(compactionTaskName("item-health", catalog)).owns;
    const summary = declarations.tasks.get("telemetry-aggregate");

    expect(summary?.reads).toEqual(expect.arrayContaining(census));
    expect(summary?.kind === "retention" ? summary.series?.aggregate : undefined).toEqual({ unit: "forever" });
  });

  test("the trials task owns only the trial trace folders and reads nothing", () => {
    const trials = declarations.tasks.get("trials");

    expect(trials?.owns).toEqual(testCaseIds.map(id => `${STATE_DIRNAME}/raw/traces/${TRIAL_STATE_DIRNAME}/${id}`));
    expect(trials?.reads).toEqual([]);
  });

  test("one task rewrites history", () => {
    expect([...declarations.tasks].filter(([, policy]) => policy.kind === "history").map(([name]) => name)).toEqual(["corpus-squash"]);
  });

  test("every state folder a task owns is one the registry files a ledger in", () => {
    // A trial compaction's folders are held to its roots by the set check, and the trials task's folders above.
    const stray = [...declarations.tasks]
      .filter(([name]) => name !== "trials" && !name.startsWith("compact-trial-"))
      .flatMap(([name, policy]) => policy.owns.filter(folder => folder.split("/")[0] === STATE_DIRNAME && !registryFolders.has(folder))
        .map(folder => `${name} owns ${folder}`));

    expect(stray).toEqual([]);
  });
});
