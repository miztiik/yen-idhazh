/** Which indexed years does a compaction wake expire, which of their files does it delete, and when does it refuse or stop short? */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { PeriodEntry } from "../src/declare-period-entries";
import { ManualActionError } from "../src/declare-task-errors";
import { daysFromTo } from "../src/name-utc-periods";
import { removeCheckouts, plantFiles } from "./make-checkout";
import { dataOf } from "./record-gardener-events";
import {
  at, emptyPeriod, indexPathOf, makeCompactionCheckout, packedPeriod, readIndex, wakeCompaction, writeCompactIndex,
} from "./wake-compaction";

// A year of 36 kept months expires on the first day of the month 36 months after its end: 2026 on 2030-01-01.
const KNOBS = { daily_keep_days: 45, monthly_keep_days: 93, yearly_keep_months: 36, yearly_prune_enable: true };
const yearFile = (year: string, format = "parquet"): string => `state/compact/gardener/yearly/${year}/${year}.${format}`;
const present = (root: string, paths: readonly string[]): boolean[] => paths.map(path => existsSync(at(root, path)));

afterEach(removeCheckouts);

// Indexed years, and day and month marks already past everything due in early 2030, every day after the month mark
// named, so a wake has only the years to look at. A year file holds text no reader could open: expiry deletes it by name.
async function indexedYears(years: Readonly<Record<string, "packed" | "empty">>): Promise<string> {
  const root = await makeCompactionCheckout();
  const entries: PeriodEntry[] = [];
  for (const [year, state] of Object.entries(years).sort()) {
    if (state === "empty") {
      entries.push(emptyPeriod(year));
      continue;
    }
    const text = `no reader can open the file of ${year}`;
    await plantFiles(root, { [yearFile(year)]: text });
    entries.push(packedPeriod(year, text.length));
  }
  await writeCompactIndex(root, "yearly", entries);
  await writeCompactIndex(root, "monthly", [emptyPeriod("2029-10")]);
  await writeCompactIndex(root, "daily", daysFromTo("2029-11-01", "2029-12-30").map(emptyPeriod));
  return root;
}

const ONE_YEAR_DUE = { 2026: "packed", 2027: "empty", 2028: "empty" } as const;

describe("a compaction's yearly expiry", () => {
  test.each<{ when: string; today: string; knobs: Readonly<Record<string, number>>; years: string[] }>([
    { when: "the day before a year is due", today: "2029-12-31", knobs: {}, years: [] },
    { when: "the day a year is due", today: "2030-01-01", knobs: {}, years: ["2026"] },
    { when: "a year that is kept one month longer", today: "2030-01-01", knobs: { yearly_keep_months: 37 }, years: [] },
  ])("on $when it says which years it chose, then takes exactly those", async ({ today, knobs, years }) => {
    const root = await indexedYears(ONE_YEAR_DUE);
    const due = years.length > 0;

    const { pass, events } = await wakeCompaction(root, { ...KNOBS, ...knobs }, { today });

    expect(dataOf(events, "gardener_expired_years_chosen")).toEqual({ severity: "info", ledger: "gardener", years });
    expect(pass).toMatchObject({
      taken: years.map(year => yearFile(year)), written: due ? [indexPathOf("yearly")] : [], stopped_because: "exhausted", resume_from: null,
    });
    expect(pass.periods?.years_expired).toEqual(years);
    expect(present(root, [yearFile("2026")])).toEqual([!due]);
    const index = await readIndex(root, "yearly");
    expect(index.expired_through).toBe(due ? "2026" : null);
    expect([index.entries.map(entry => entry.covers), index.coverage.map(entry => entry.covers)])
      .toEqual([due ? [] : ["2026"], ["2027", "2028"]]);
  });

  test("a declaration that does not prune years says nothing of them and takes none", async () => {
    const root = await indexedYears(ONE_YEAR_DUE);

    const { pass, events } = await wakeCompaction(root, { ...KNOBS, yearly_prune_enable: false }, { today: "2030-01-01" });

    expect(events.map(event => event.type)).not.toContain("gardener_expired_years_chosen");
    expect(pass).toMatchObject({ taken: [], written: [] });
    expect(present(root, [yearFile("2026")])).toEqual([true]);
  });

  test("a dry run reports the year it would expire and leaves its file and the index as they were", async () => {
    const root = await indexedYears(ONE_YEAR_DUE);

    const { pass, events } = await wakeCompaction(root, { ...KNOBS, dry_run: true }, { today: "2030-01-01" });

    expect(dataOf(events, "gardener_expired_years_chosen").years).toEqual(["2026"]);
    expect(pass).toMatchObject({ dry_run: true, taken: [yearFile("2026")], written: [indexPathOf("yearly")] });
    expect(present(root, [yearFile("2026")])).toEqual([true]);
    expect((await readIndex(root, "yearly")).expired_through).toBeNull();
  });

  test("every format of an expired year goes, and a year no index names stays", async () => {
    const root = await indexedYears(ONE_YEAR_DUE);
    await plantFiles(root, { [yearFile("2026", "json")]: "the same year as lines", [yearFile("2025")]: "a year no index names" });
    const due = [yearFile("2026"), yearFile("2026", "json")];

    const { pass } = await wakeCompaction(root, KNOBS, { today: "2030-01-01" });

    expect(pass.taken).toEqual(due);
    expect(pass.bytes_freed).toBe("no reader can open the file of 2026".length + "the same year as lines".length);
    expect(present(root, [...due, yearFile("2025")])).toEqual([false, false, true]);
  });

  test("a wake takes at most its cap of years, an empty one included, and turning the prune off keeps what it expired", async () => {
    const root = await indexedYears({ 2024: "packed", 2025: "empty", 2026: "packed", 2027: "empty", 2028: "empty" });
    const wakes: unknown[] = [];

    for (let number = 1; number <= 4; number += 1) {
      const { pass } = await wakeCompaction(root, { ...KNOBS, max_periods_per_run: 1 }, { today: "2030-01-01" });
      wakes.push([
        pass.periods?.years_expired, pass.stopped_because, pass.resume_from, (await readIndex(root, "yearly")).expired_through,
        pass.written.length,
      ]);
    }

    expect(wakes).toEqual([
      [["2024"], "ceiling", "2025", "2024", 1],
      [["2025"], "ceiling", "2026", "2025", 1],
      [["2026"], "exhausted", null, "2026", 1],
      [[], "exhausted", null, "2026", 0],
    ]);
    expect(present(root, [yearFile("2024"), yearFile("2026")])).toEqual([false, false]);
    const expired = await readFile(at(root, indexPathOf("yearly")));
    const { pass: disabled } = await wakeCompaction(root, { ...KNOBS, yearly_prune_enable: false }, { today: "2030-01-01" });
    expect([disabled.written, await readFile(at(root, indexPathOf("yearly")))]).toEqual([[], expired]);
  });

  test("a range that would skip an older indexed year is refused at it, and nothing is taken", async () => {
    const root = await indexedYears({ 2026: "packed", 2027: "packed", 2028: "empty" });

    const { pass, events } = await wakeCompaction(root, KNOBS, { today: "2031-01-01", operator_range: ["2027-01", "2027-12"] });

    expect(pass).toMatchObject({ taken: [], written: [], stopped_because: "deferred", resume_from: "2026", fault: "range-starts-late" });
    expect(events.map(event => event.type)).not.toContain("gardener_expired_years_chosen");
    expect(dataOf(events, "gardener_period_refused")).toMatchObject({
      severity: "warning", step: "expire-years", period: "2026", fault: "range-starts-late",
    });
    expect(present(root, [yearFile("2026"), yearFile("2027")])).toEqual([true, true]);
    expect((await readIndex(root, "yearly")).expired_through).toBeNull();
  });

  test("a yearly index this build cannot read stops the wake before any year goes", async () => {
    const root = await indexedYears(ONE_YEAR_DUE);
    await plantFiles(root, { [indexPathOf("yearly")]: "not json" });

    const wake = wakeCompaction(root, KNOBS, { today: "2030-01-01" });

    await expect(wake).rejects.toBeInstanceOf(ManualActionError);
    await expect(wake).rejects.toThrow(`${indexPathOf("yearly")} is a compact index this build cannot read`);
    expect(present(root, [yearFile("2026")])).toEqual([true]);
  });
});
