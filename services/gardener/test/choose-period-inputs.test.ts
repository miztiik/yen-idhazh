/** Which closed periods may a scheduled Gardener task list, and which paths does each of its folders name? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import type { TaskPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { pathsForTask, periodsInRange, scheduledRange } from "../src/choose-period-inputs";
import { TaskInputError } from "../src/declare-task-errors";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildDeclaration } from "./build-gardener-config";

const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(`${COMMITTED_CONFIG}/ledgers.json`, "utf8")));
const { tasks } = await readGardenerDeclarations(COMMITTED_CONFIG);
const TODAY = "2026-09-27";

const retention = (changes: Record<string, unknown>): TaskPolicy => TaskPolicySchema.parse(buildDeclaration("retention", "active", changes));
const pathsOf = (name: string, policy: TaskPolicy, range: [string, string] | null, today = TODAY) => pathsForTask({ name, policy, today }, range, catalog);

describe("the range a scheduled task reads", () => {
  test.each<[string, string, Record<string, unknown>, [string, string] | null]>([
    ["a task that counts its window to the day before it", "traces", { window: { unit: "days", value: 7 } }, ["2026-09-13", "2026-09-20"]],
    ["a task whose reader keeps today and the window's days before it", "digest-fragments", { window: { unit: "days", value: 7 } }, ["2026-09-12", "2026-09-19"]],
    ["a window of days with its own lookback", "traces", { window: { unit: "days", value: 7 }, lookback: 2 }, ["2026-09-18", "2026-09-20"]],
    ["a window of months, with the default lookback", "telemetry-aggregate", { window: { unit: "months", value: 14 } }, ["2025-05", "2025-07"]],
    ["a window of months with its own lookback", "telemetry-aggregate", { window: { unit: "months", value: 14 }, lookback: 1 }, ["2025-06", "2025-07"]],
    ["a window that keeps for ever", "traces", { window: { unit: "forever" } }, null],
  ])("%s", (_label, name, changes, range) => {
    expect(scheduledRange(name, retention(changes), TODAY)).toEqual(range);
  });

  test("a visual prune counts its window the way the digest fragments do", () => {
    expect(scheduledRange("visual-prune", retention({ window: { unit: "days", value: 7 } }), TODAY)).toEqual(["2026-09-12", "2026-09-19"]);
  });

  test("a compaction, a collection and a history task have none: each step chooses its own periods", () => {
    for (const [name, policy] of tasks) {
      if (policy.kind !== "retention") expect(scheduledRange(name, policy, TODAY), name).toBeNull();
    }
  });
});

describe("a range expanded into the periods it names", () => {
  test("a day range names every day of it and the months it touches", () => {
    const { days, months } = periodsInRange(["2026-07-30", "2026-08-02"]);

    expect(days).toEqual(["2026-07-30", "2026-07-31", "2026-08-01", "2026-08-02"]);
    expect(months).toEqual(["2026-07", "2026-08"]);
  });

  test("a month range names every day of every month, leap years included", () => {
    const { days, months } = periodsInRange(["2028-01", "2028-02"]);

    expect(months).toEqual(["2028-01", "2028-02"]);
    expect(days).toHaveLength(31 + 29);
    expect([days[0], days.at(-1)]).toEqual(["2028-01-01", "2028-02-29"]);
  });

  test.each<[string, [string, string]]>([
    ["endpoints of different grains", ["2026-08", "2026-08-31"]], ["a range that runs backwards", ["2026-08-31", "2026-08-01"]],
    ["a month range that runs backwards", ["2026-09", "2026-08"]], ["a day that is not a day", ["2026-02-30", "2026-03-01"]],
    ["text", ["yesterday", "today"]], ["a date written without hyphens", ["20260801", "20260802"]],
  ])("refuses %s", (_label, range) => {
    expect(() => periodsInRange(range)).toThrow(TaskInputError);
  });
});

describe("the paths a task may list", () => {
  test("a compaction lists its ledger's three marks and nothing else, whatever the range", () => {
    const compactions = [...tasks].filter(([name, policy]) => policy.kind === "compaction" && !name.startsWith("compact-trial-"));

    expect(compactions.length).toBeGreaterThan(15);
    for (const [name, policy] of compactions) {
      if (policy.kind !== "compaction") continue;
      const compact = `state/compact/${catalog.require(policy.ledger).prefix}`;
      for (const range of [null, ["2026-08", "2026-08"] as [string, string]]) {
        expect(pathsOf(name, policy, range), name).toEqual([`${compact}/index/daily.json`, `${compact}/index/monthly.json`, `${compact}/index/yearly.json`]);
      }
    }
  });

  test("a trial compaction lists only its declared roots' indexes, with the trial name ahead of the ledger and the tier first", () => {
    const policy = tasks.get("compact-trial-item-health");
    if (policy?.kind !== "compaction") throw new Error("compact-trial-item-health is not a committed compaction");

    const paths = pathsOf("compact-trial-item-health", policy, null);

    expect(paths).toEqual(policy.state_roots.flatMap(root => ["daily", "monthly", "yearly"].map(period => `state/compact/${root.split("/").slice(1).join("/")}/item-health/index/${period}.json`)).sort());
    expect(paths).not.toContain("state/compact/item-health/index/daily.json");
  });

  test("a task that reads a ledger names its day, the ledger's periods and marks, and nothing else", () => {
    const policy = retention({
      owns: ["frontend/public/telemetry"], appends_to: ["item-health-summary"],
      reads: ["state/compact/item-health", "state/raw/item-health", "state/raw/item-health-summary"], window: { unit: "months", value: 14 },
    });

    expect(pathsOf("telemetry-aggregate", policy, ["2026-09-20", "2026-09-20"])).toEqual([
      "frontend/public/telemetry/2026/09/20", "frontend/public/telemetry/2026/09/20.json", "frontend/public/telemetry/2026/09/20.jsonl",
      "frontend/public/telemetry/2026/09/20.parquet", "state/compact/item-health/daily/2026/09/20.json", "state/compact/item-health/daily/2026/09/20.parquet",
      "state/compact/item-health/index/daily.json", "state/compact/item-health/index/monthly.json", "state/compact/item-health/index/yearly.json",
      "state/compact/item-health/yearly/2026/2026.json", "state/compact/item-health/yearly/2026/2026.parquet",
      "state/raw/item-health-summary/2026/09/20", "state/raw/item-health/2026/09/20",
    ]);
  });

  test("a month range names the month's folder, its files in each format, the ledger's daily folder and its year", () => {
    const policy = retention({ owns: ["state/seen-summary"], reads: ["state/compact/item-health"], window: { unit: "months", value: 14 } });

    expect(pathsOf("summary", policy, ["2026-07", "2026-08"])).toEqual([
      "state/compact/item-health/daily/2026/07", "state/compact/item-health/daily/2026/08",
      "state/compact/item-health/index/daily.json", "state/compact/item-health/index/monthly.json", "state/compact/item-health/index/yearly.json",
      "state/compact/item-health/monthly/2026/07.json", "state/compact/item-health/monthly/2026/07.parquet",
      "state/compact/item-health/monthly/2026/08.json", "state/compact/item-health/monthly/2026/08.parquet",
      "state/compact/item-health/yearly/2026/2026.json", "state/compact/item-health/yearly/2026/2026.parquet",
      "state/seen-summary/2026-07.csv", "state/seen-summary/2026-07.json", "state/seen-summary/2026-07.parquet", "state/seen-summary/2026-08.csv",
      "state/seen-summary/2026-08.json", "state/seen-summary/2026-08.parquet", "state/seen-summary/2026/07", "state/seen-summary/2026/07.parquet",
      "state/seen-summary/2026/08", "state/seen-summary/2026/08.parquet",
    ].sort());
  });

  test("a raw ledger folder names its month folders for a month range", () => {
    const policy = retention({ owns: [], reads: ["state/raw/item-health"], window: { unit: "months", value: 14 } });

    expect(pathsOf("summary", policy, ["2026-07", "2026-08"])).toEqual(["state/raw/item-health/2026/07", "state/raw/item-health/2026/08"]);
  });

  test("a nested trial traces folder is walked as the dated tree it is, one folder for each named day", () => {
    const policy = retention({ owns: ["state/raw/traces/pipeline-tests/case-2026-09-20"], window: { unit: "days", value: 90 } });

    const paths = pathsOf("trials", policy, ["2026-09-20", "2026-09-22"]);

    for (const day of ["20", "21", "22"]) expect(paths).toContain(`state/raw/traces/pipeline-tests/case-2026-09-20/2026/09/${day}`);
  });

  test("a task with no range lists nothing, and a visual prune also lists the first kept day", () => {
    const policy = retention({ owns: ["frontend/public/digest"], window: { unit: "days", value: 30 } });

    expect(pathsOf("traces", policy, null)).toEqual([]);
    expect(pathsOf("visual-prune", policy, ["2026-08-01", "2026-08-01"])).toEqual([
      "frontend/public/digest/2026/08/01", "frontend/public/digest/2026/08/01.json", "frontend/public/digest/2026/08/01.jsonl",
      "frontend/public/digest/2026/08/01.parquet", "frontend/public/digest/2026/08/28", "frontend/public/digest/2026/08/28.json",
      "frontend/public/digest/2026/08/28.jsonl", "frontend/public/digest/2026/08/28.parquet",
    ].sort());
  });

  test("a folder outside state is never read as a ledger's, even when it holds a raw folder", () => {
    const policy = retention({ owns: ["elsewhere/raw/item-health"], window: { unit: "days", value: 7 } });

    expect(pathsOf("traces", policy, ["2026-09-20", "2026-09-20"])).toEqual(["elsewhere/raw/item-health/2026/09/20", "elsewhere/raw/item-health/2026/09/20.json", "elsewhere/raw/item-health/2026/09/20.jsonl", "elsewhere/raw/item-health/2026/09/20.parquet"]);
  });
});
