/** Does every raw-and-compact ledger declare what the committed registry requires? */
import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CanaryRunRowReadContracts, CanaryVerdictRowReadContracts, LedgerNameSchema, PlannerLedgerNameSchema,
} from "@idhazh/common-contracts";
import type { PlannerLedgerName } from "@idhazh/common-contracts";
import { RETIRED_THRESHOLD_COLUMNS } from "@idhazh/common-contracts/similarity-judge/threshold-row";
import { z } from "zod";
import { resolveCouncilLedger } from "../src/council-ledger-registration";
import {
  councilRunRecordsAdmission, hostFingerprintAdmission, itemHealthAdmission, JUDGE_LEDGER_BRIDGE_VERSION,
  judgeLedgerContract, LEDGER_DECLARATIONS, OTHER_GRAIN_LEDGERS, storyClustersAdmission,
  summaryQualityEvalsAdmission, taskPerformanceAdmission, visualDesignAttemptsAdmission,
} from "../src";
import type {
  DoorLedgerDeclaration, DoorLedgerName, LedgerDeclaration, LedgerDeclarations, PlannerLedgerDeclaration,
} from "../src";
import { listDeclaredColumns } from "../src/list-declared-columns";
import type { VerifiedCouncilRow } from "../src/read-council-ledger-file";
import { PLANNER_ROW_KEYS, settlePlannerRows } from "../src/row-identity";
import { settleCouncilLedgerRows } from "../src/settle-council-ledger-rows";
import { DAY, held, marksOf, unitId } from "./held-ledger-row";
import { plannerRecordings } from "./planner-recordings";

const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
// A loose projection of the one committed registry file: names and grains only, so this test mirrors none of its schema.
const RegistryProjection = z.object({
  families: z.array(z.object({ ledgers: z.array(z.object({ name: z.string(), grain: z.string() })) })),
});
const registered = RegistryProjection.parse(
  JSON.parse(await readFile(resolve(REPOSITORY_ROOT, "config/ledgers.json"), "utf8")),
).families.flatMap(family => family.ledgers);

const declarations: readonly LedgerDeclaration<object>[] = Object.values(LEDGER_DECLARATIONS);
const door = (ledger: DoorLedgerName): DoorLedgerDeclaration<object> => LEDGER_DECLARATIONS[ledger];
const sorted = (names: readonly string[]) => [...names].sort();

describe("the registry of declarations", () => {
  test("declares exactly the ledgers config/ledgers.json registers as raw-and-compact", () => {
    const rawAndCompact = registered.filter(({ grain }) => grain === "raw-and-compact").map(({ name }) => name);
    const otherGrains = registered.filter(({ grain }) => grain !== "raw-and-compact").map(({ name }) => name);

    expect(sorted(Object.keys(LEDGER_DECLARATIONS))).toEqual(sorted(rawAndCompact));
    expect(sorted(OTHER_GRAIN_LEDGERS)).toEqual(sorted(otherGrains));
    expect(sorted(LedgerNameSchema.options)).toEqual(sorted([...rawAndCompact, ...otherGrains]));
  });

  test("a deleted, an extra or a misfiled entry, or a door declaration that does not say what an unreadable file means, is a compile error", () => {
    const { seen: _removed, ...withoutSeen } = LEDGER_DECLARATIONS;
    // @ts-expect-error - the registry type requires every raw-and-compact ledger, so a deleted entry fails tsc
    const incomplete: LedgerDeclarations = withoutSeen;
    const extra: LedgerDeclarations = {
      ...LEDGER_DECLARATIONS,
      // @ts-expect-error - a ledger of another grain is not declared here
      traces: LEDGER_DECLARATIONS.seen,
    };
    // @ts-expect-error - one ledger's declaration filed under another ledger's name
    const misfiled: LedgerDeclarations = { ...LEDGER_DECLARATIONS, seen: LEDGER_DECLARATIONS.published };
    const { unreadable: _unsaid, ...withoutPolicy } = LEDGER_DECLARATIONS.seen;
    // @ts-expect-error - a door declaration says what a compaction does with a file it cannot read
    const undecided: DoorLedgerDeclaration<object> = withoutPolicy;

    expect(Object.keys(incomplete)).not.toContain("seen");
    expect(Object.keys(extra)).toContain("traces");
    expect<string>(misfiled.seen.ledger).toBe("published");
    expect(undecided.unreadable).toBeUndefined();
  });

  test("files every declaration under its own name", () => {
    for (const [name, declaration] of Object.entries(LEDGER_DECLARATIONS)) expect<string>(declaration.ledger).toBe(name);
  });

  test("lays a year out as one group for the planner family and as one group per month for every other ledger", () => {
    for (const declaration of declarations) {
      const planner = PlannerLedgerNameSchema.safeParse(declaration.ledger).success;
      expect(declaration).toMatchObject(planner
        ? { storage: "planner", yearlyLayout: "single-group" } : { storage: "door", yearlyLayout: "month-groups" });
    }
  });

  test("says what a compaction does with a file it cannot read: refuse for the host fingerprints, set aside for every other door ledger, nothing for the planner family", () => {
    const doors = declarations.filter((declaration): declaration is DoorLedgerDeclaration<object> => declaration.storage === "door");
    const named = (policy: string) => sorted(doors.filter(({ unreadable }) => unreadable === policy).map(({ ledger }) => ledger));

    expect(named("refuse")).toEqual(["host-fingerprint"]);
    expect(sorted([...named("refuse"), ...named("set-aside")])).toEqual(sorted(doors.map(({ ledger }) => ledger)));
    for (const declaration of declarations.filter(({ storage }) => storage === "planner")) {
      expect("unreadable" in declaration, declaration.ledger).toBe(false);
    }
  });

  test("declares a row dateless exactly when its contract has no date cell, and no other ledger than the four named", () => {
    for (const declaration of declarations) {
      const contract = declaration.storage === "door" ? declaration.admission.contracts[0] : declaration.contract;
      expect(declaration.dateless).toBe(!listDeclaredColumns(contract.schema).has("date"));
    }
    expect(sorted(declarations.filter(({ dateless }) => dateless).map(({ ledger }) => ledger)))
      .toEqual(["feed-retirements", "holdout-pairs", "published", "seen"]);
  });

  test("keeps one Gardener record row for each task of each run of a day", () => {
    expect(door("gardener").key).toEqual(["date", "run_id", "task"]);
  });

  test("keeps one picture-cleanup row for each run of a day", () => {
    expect(door("visual-prunes").key).toEqual(["date", "run_id"]);
  });

  test("keys only cells its contract declares", () => {
    for (const declaration of declarations) {
      const contract = declaration.storage === "door" ? declaration.admission.contracts[0] : declaration.contract;
      const columns = listDeclaredColumns(contract.schema);
      for (const cell of declaration.key) expect(columns.has(cell), `${declaration.ledger} key cell ${cell}`).toBe(true);
    }
  });

  test("takes the native judge ledgers' key and current stamp from their shared declarations", () => {
    for (const ledger of ["pair-verdicts", "threshold-history"] as const) {
      const described = judgeLedgerContract({ version: JUDGE_LEDGER_BRIDGE_VERSION, operation: "describe", ledger });
      if (described.operation !== "describe") throw new Error("expected the bridge to describe the ledger");
      const declared = LEDGER_DECLARATIONS[ledger];

      expect(declared.key).toEqual(described.settle_key);
      expect(declared.admission.contracts[0].schemaVersion).toBe(described.schema_version);
    }
    expect(LEDGER_DECLARATIONS["threshold-history"].admission.migrate?.retired).toEqual(RETIRED_THRESHOLD_COLUMNS);
  });

  test("reuses the stored-row reader's admission wherever a ledger's history needed a port", () => {
    expect(LEDGER_DECLARATIONS["council-run-records"].admission).toBe(councilRunRecordsAdmission);
    expect(LEDGER_DECLARATIONS["host-fingerprint"].admission).toBe(hostFingerprintAdmission);
    expect(LEDGER_DECLARATIONS["item-health"].admission).toBe(itemHealthAdmission);
    expect(LEDGER_DECLARATIONS["story-clusters"].admission).toBe(storyClustersAdmission);
    expect(LEDGER_DECLARATIONS["summary-quality-evals"].admission).toBe(summaryQualityEvalsAdmission);
    expect(LEDGER_DECLARATIONS["task-performance"].admission).toBe(taskPerformanceAdmission);
    expect(LEDGER_DECLARATIONS["visual-design-attempts"].admission).toBe(visualDesignAttemptsAdmission);
  });

  test("the council reader opens the stamp each council ledger is written with", () => {
    for (const ledger of [
      "canary-runs", "canary-verdicts", "pair-verdicts", "threshold-history", "summary-quality-ratings", "item-health",
    ] as const) {
      // Stamps are YYYY-MM-DD, so their string order is their date order.
      expect(resolveCouncilLedger(ledger).version >= door(ledger).admission.contracts[0].schemaVersion, ledger).toBe(true);
    }
  });

  test("reads a canary file under the stamp it was written with, current contract first", () => {
    for (const [ledger, accepted] of [
      ["canary-runs", CanaryRunRowReadContracts], ["canary-verdicts", CanaryVerdictRowReadContracts],
    ] as const) {
      const { contracts } = LEDGER_DECLARATIONS[ledger].admission;
      expect(contracts.map(({ schemaVersion }) => schemaVersion)).toEqual(accepted.map(({ schemaVersion }) => schemaVersion));
      expect(contracts.map(({ schema }) => schema)).toEqual(accepted.map(({ schema }) => schema));
    }
  });
});

describe("the summary quality ratings settle by their whole key", () => {
  const rating = { date: DAY, run_id: `${DAY}-1`, item_id: "ai-01", digest_run_id: `${DAY}-2`, case_kind: "article" };
  const kept = (second: object) => marksOf(door("summary-quality-ratings").settle([
    [held("summary-quality-ratings", { ...rating, mark: "first" }, { unit: 1 })],
    [held("summary-quality-ratings", { ...second, mark: "second" }, { unit: 2 })],
  ]).rows);

  test.each([
    ["date", "2026-12-02"], ["run_id", `${DAY}-3`], ["item_id", "ai-02"], ["digest_run_id", `${DAY}-4`],
    ["case_kind", "self_check"],
  ])("two rows that differ only in %s stay two rows", (cell, other) => {
    expect(kept({ ...rating, [cell]: other })).toEqual(["first", "second"]);
  });

  test("two rows of one key stay one row", () => {
    expect(kept(rating)).toEqual(["first"]);
  });
});

describe("the planner family keeps its own settlement", () => {
  const planner = (name: PlannerLedgerName): PlannerLedgerDeclaration<object> => LEDGER_DECLARATIONS[name];

  test("keys by the table the planner settlement reads, and ranks no work unit", () => {
    for (const recording of plannerRecordings()) {
      expect(planner(recording.name).key).toBe(PLANNER_ROW_KEYS[recording.name]!);
      const second = plannerRecordings("2026-10-20", 2).find(({ name }) => name === recording.name)!;

      // Every attempt is a fact, so a second attempt is a second row. Discovery has no attempt: one address, one row.
      expect(planner(recording.name).settle([[recording.row], [second.row]]))
        .toHaveLength(recording.name === "discovered-articles" ? 1 : 2);
      expect(planner(recording.name).settle([[recording.row, recording.row]])).toEqual([recording.row]);
    }
  });

  test("agrees with settlePlannerRows and refuses a conflicting duplicate", () => {
    for (const recording of plannerRecordings()) {
      if (recording.name === "discovered-articles") continue;
      const keyed = new Set(PLANNER_ROW_KEYS[recording.name]);
      const changed = Object.entries(recording.row).find(([cell, value]) => !keyed.has(cell) && typeof value === "string")!;
      const conflicting = { ...recording.row, [changed[0]]: `${String(changed[1])}!` };
      const refusal = `conflicting duplicate ${recording.name} record`;

      expect(() => planner(recording.name).settle([[recording.row, conflicting]])).toThrow(refusal);
      expect(() => settlePlannerRows([recording.row, conflicting], recording.name)).toThrow(refusal);
    }
  });

  test("keeps the earliest first sight of a discovered address", () => {
    const [discovered] = plannerRecordings();
    const earlier = { ...discovered!.row, first_seen_at: "2026-10-20T09:00:00.123Z" };

    expect(planner("discovered-articles").settle([[discovered!.row], [earlier]])).toEqual([earlier]);
    expect(planner("discovered-articles").settle([[earlier], [discovered!.row]])).toEqual([earlier]);
  });
});

type CouncilCase = readonly (readonly (readonly [mark: string, unit: number, attempt: number, canary: string])[])[];

describe("the council reader's settlement and the declared one", () => {
  const council = (unit: number, attempt: number, canary: string, mark: string): VerifiedCouncilRow => ({
    unitId: unitId(unit), key: JSON.stringify(["run1", canary]),
    value: { date: DAY, run_id: "run1", attempt, row: { mark } },
  });
  const stored = (unit: number, attempt: number, canary: string, mark: string, date = DAY) =>
    held("canary-runs", { date, run_id: "run1", canary_id: canary, mark }, { unit, attempt, covers: date });

  test("keep the same rows over one day, which is all the council reader reads at once", () => {
    const cases: readonly CouncilCase[] = [
      [[["first try", 1, 1, "c1"]], [["other writer", 2, 1, "c1"]], [["rerun", 1, 2, "c1"], ["another key", 3, 1, "c2"]]],
      [[["rerun", 1, 2, "c1"]], [["first try", 1, 1, "c1"]]],
      [[["a", 1, 1, "c1"], ["b", 1, 1, "c2"]], [["c", 1, 1, "c1"]]],
    ];
    for (const files of cases) {
      const fromCouncil = settleCouncilLedgerRows(
        files.map(file => file.map(([mark, unit, attempt, canary]) => council(unit, attempt, canary, mark))));
      const declared = door("canary-runs").settle(
        files.map(file => file.map(([mark, unit, attempt, canary]) => stored(unit, attempt, canary, mark))));

      expect(marksOf(declared.rows)).toEqual(fromCouncil.map(({ row }) => row.mark));
    }
  });

  test("differ only across days: the declared key keeps a run and canary seen on two days as two records", () => {
    const twoDays = [[stored(1, 1, "c1", "monday", "2026-12-01")], [stored(2, 1, "c1", "tuesday", "2026-12-02")]];

    // The council reader's key leaves out `date`, which is right only because it settles one day at a time.
    expect(marksOf(door("canary-runs").settle(twoDays).rows)).toEqual(["monday", "tuesday"]);
  });
});
