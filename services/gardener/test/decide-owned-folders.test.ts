/** Do declarations grant only their own named ledger and collection folders, and nothing broader? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import type { TaskPolicy } from "@idhazh/common-contracts";
import { containsPath, ownedPrefixes } from "../src/decide-owned-folders";
import { TaskInputError } from "../src/declare-task-errors";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildDeclaration } from "./build-gardener-config";

const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(`${COMMITTED_CONFIG}/ledgers.json`, "utf8")));
const { tasks } = await readGardenerDeclarations(COMMITTED_CONFIG);

const policyOf = (name: string): TaskPolicy => {
  const policy = tasks.get(name);
  if (policy === undefined) throw new Error(`${name} is not a committed declaration`);
  return policy;
};
const compaction = (changes: Record<string, unknown> = {}) => TaskPolicySchema.parse(buildDeclaration("compaction", "active", changes));

describe("a task that is not a compaction", () => {
  test.each<[string, string[]]>([
    ["traces", ["traces"]],
    ["digest-fragments", ["digest-fragments"]],
    ["telemetry-aggregate", ["item-health-summary"]],
    ["workflow-artifacts", []],
    ["workflow-runs", []],
    ["trials", []],
  ])("%s keeps its configured folders when it names %j", (name, ledgers) => {
    const policy = policyOf(name);

    expect(ownedPrefixes(policy, ledgers, catalog)).toEqual(policy.owns);
  });

  test("a ledger's declaration refuses a different ledger's configured folder", () => {
    expect(() => ownedPrefixes(policyOf("traces"), ["digest-fragments"], catalog)).toThrow("not an owned folder");
  });
});

describe("a compaction", () => {
  test("derives its ledger folders from the registry, and refuses another ledger's", () => {
    const declared = compaction();

    expect(ownedPrefixes(declared, [], catalog)).toEqual(["state/raw/gardener", "state/compact/gardener"]);
    expect(() => ownedPrefixes(compaction({ ledger: "council-run-records" }), [], catalog)).toThrow("not an owned folder");
  });

  test("naming a ledger does not grant the raw writer's folder to a compact-only task", () => {
    expect(ownedPrefixes(compaction({ owns: ["state/compact/gardener"] }), [], catalog)).toEqual(["state/compact/gardener"]);
  });

  test("every committed compaction owns exactly folders of its ledger and its roots", () => {
    const compactions = [...tasks].filter(([, policy]) => policy.kind === "compaction");

    expect(compactions.length).toBeGreaterThan(20);
    for (const [name, policy] of compactions) expect(ownedPrefixes(policy, [], catalog), name).toEqual(policy.owns);
  });

  test("a trial root is spliced in ahead of the ledger's folder, tier first", () => {
    const trial = compaction({
      ledger: "item-health", state_roots: ["state/pipeline-tests/case-a"],
      owns: ["state/raw/pipeline-tests/case-a/item-health", "state/compact/pipeline-tests/case-a/item-health"],
    });
    const production = compaction({ ledger: "item-health", state_roots: ["state/pipeline-tests/case-a"], owns: ["state/raw/item-health"] });

    expect(ownedPrefixes(trial, [], catalog)).toEqual(trial.owns);
    expect(() => ownedPrefixes(production, [], catalog)).toThrow("not an owned folder");
  });

  test("a root outside state is refused rather than read as its tail", () => {
    const stray = compaction({ state_roots: ["elsewhere/case-a"] });

    expect(() => ownedPrefixes(stray, [], catalog)).toThrow("not a state root");
  });
});

describe("a blanket claim", () => {
  test.each(["state", "state/raw", "state/compact"])("%s is refused before anything else is checked", root => {
    const claim = TaskPolicySchema.parse(buildDeclaration("retention", "active", { owns: [root] }));

    expect(() => ownedPrefixes(claim, [], catalog)).toThrow("blanket state");
    expect(() => ownedPrefixes(claim, [], catalog)).toThrow(TaskInputError);
  });
});

describe("whether a path sits inside a folder", () => {
  test.each<[string, string, boolean]>([
    ["state/traces/2026/09/01", "state/traces", true],
    ["state/traces", "state/traces", true],
    ["state/traces-old/2026", "state/traces", false],
    ["state", "state/traces", false],
    ["state//traces/./x", "state/traces", true],
    ["/state/traces", "state/traces", false],
  ])("%s is inside %s: %p", (path, folder, inside) => {
    expect(containsPath(path, folder)).toBe(inside);
  });
});
