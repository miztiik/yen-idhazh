/** Which task serves each declaration, and which declaration is refused because nothing serves it or the kind disagrees? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { bindGardenerTask, GardenerTaskDiscoveryError } from "../src/bind-gardener-task";
import { ownedPrefixes } from "../src/decide-owned-folders";
import { GARDENER_TASKS } from "../src/declare-gardener-tasks";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import type { GardenerTask, ServedTask } from "../src/declare-task-function";
import { foldersOf, stagedPathOf } from "../src/name-ledger-folders";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { COMMITTED_CONFIG, committedPolicy } from "./build-committed-task-run";

const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));
const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);

// A task that is never run here: binding hands one back, it does not call it.
const never: GardenerTask = () => { throw new Error("binding hands a task back; it never runs one"); };
const retention: ServedTask = { kind: "retention", run: never, ownedLedgers: [] };
const compaction: ServedTask = { kind: "compaction", run: never, ownedLedgers: [] };

describe("a declaration binds to the task of its own name before the shared task of its kind", () => {
  const tables: GardenerTaskTables = { named: { "old-days": retention }, shared: { compaction } };

  test("its own name first, then its kind", () => {
    expect(bindGardenerTask("old-days", "retention", tables)).toBe(retention);
    expect(bindGardenerTask("compact-seen", "compaction", tables)).toBe(compaction);
  });

  test("a task of its own name is never replaced by the shared one when the kinds disagree", () => {
    expect(() => bindGardenerTask("old-days", "compaction", tables)).toThrow(GardenerTaskDiscoveryError);
    expect(() => bindGardenerTask("old-days", "compaction", tables)).toThrow("a compaction task and the task that serves it serves the retention kind");
  });
});

describe("a declaration the shard cannot serve stops it before anything runs", () => {
  test("a declaration nothing serves is refused naming the declaration and the kind", () => {
    const refused = (() => { try { bindGardenerTask("traces", "compaction", { named: {}, shared: { retention } }); } catch (error) { return error; } })();

    expect(refused).toBeInstanceOf(GardenerTaskDiscoveryError);
    expect((refused as Error).message).toBe("config/gardener/traces.json is served by no task: no task is named traces, and none serves the compaction kind");
  });

  test("a name every object inherits is not a task", () => {
    expect(() => bindGardenerTask("constructor", "retention")).toThrow("served by no task");
  });

  test("a name that is not a slug is refused without being quoted", () => {
    const refused = (() => { try { bindGardenerTask("a b\n::error::x", "retention"); } catch (error) { return error; } })();

    expect(refused).toBeInstanceOf(GardenerTaskDiscoveryError);
    expect((refused as Error).message).not.toContain("::error::");
  });
});

describe("the tasks this build serves", () => {
  const NAMED = Object.keys(GARDENER_TASKS.named).sort();
  const COMPACTIONS = [...declarations.tasks].filter(([, policy]) => policy.kind === "compaction").map(([name]) => name).sort();

  test("are the five retention tasks by name, and one compaction task for every compaction declaration", () => {
    expect(NAMED).toEqual(["digest-fragments", "telemetry-aggregate", "traces", "trials", "visual-prune"]);
    for (const name of NAMED) expect(bindGardenerTask(name, "retention")).toBe(GARDENER_TASKS.named[name as keyof typeof GARDENER_TASKS.named]);
    expect(COMPACTIONS).not.toEqual([]);
    for (const name of COMPACTIONS) expect(bindGardenerTask(name, "compaction")).toBe(GARDENER_TASKS.shared.compaction);
  });

  test.each([...NAMED, ...COMPACTIONS])("%s serves a committed declaration of its own kind, and its folders pass the runner's ownership check", name => {
    const policy = committedPolicy(name);
    const served = bindGardenerTask(name, policy.kind);

    expect(policy.lifecycle_status).not.toBe("retired");
    expect(served.kind).toBe(policy.kind);
    expect(ownedPrefixes(policy, served.ownedLedgers, catalog)).toEqual(policy.owns);
  });

  test.each(["traces", "digest-fragments"])("%s owns exactly the folder of the ledger it is bound to own", name => {
    const served = bindGardenerTask(name, "retention");
    const [ledger] = served.ownedLedgers;

    expect(served.ownedLedgers).toHaveLength(1);
    expect(committedPolicy(name).owns).toEqual([stagedPathOf(foldersOf(catalog.require(ledger ?? "")))]);
  });

  test("telemetry-aggregate owns no folder, and the ledger it is bound to own is the one its declaration appends to", () => {
    const served = bindGardenerTask("telemetry-aggregate", "retention");
    const policy = committedPolicy("telemetry-aggregate");

    expect(policy.owns).toEqual([]);
    expect(served.ownedLedgers).toEqual(policy.appends_to);
  });

  test("the two picture-window tasks keep one window, a whole number of thirty-day months, so the report's months are exact", () => {
    const pictures = committedPolicy("visual-prune").window;
    const fragments = committedPolicy("digest-fragments").window;

    expect(fragments).toEqual(pictures);
    expect(pictures.unit === "days" && pictures.value % 30 === 0).toBe(true);
  });
});
