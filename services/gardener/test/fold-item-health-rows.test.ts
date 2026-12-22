/** Does the fold of an item-health month keep every total, answer with figures an item really had, and keep nothing of the rows it counted? */
import { describe, expect, test } from "bun:test";
import { createItemHealthFold, percentileOf } from "../src/fold-item-health-rows";
import type { FoldedRow } from "../src/fold-item-health-rows";
import { censusRow, totalsOf } from "./build-item-health-census";

const row = (cells: Partial<FoldedRow>): FoldedRow => ({
  date: "2026-08-04", stage: "publish", outcome: "ok", fetch_ms: null, extract_ms: null, summarize_ms: null, ...cells,
});

const foldOf = (rows: readonly FoldedRow[]) => {
  const fold = createItemHealthFold();
  for (const each of rows) fold.add(each);
  return fold.finish();
};

describe("a percentile is a number some item really took", () => {
  test("by nearest rank, and never by interpolation", () => {
    expect(percentileOf([5], 0.5)).toBe(5);
    expect(percentileOf([5], 0.9)).toBe(5);
    expect(percentileOf([1, 2, 3, 4], 0.5)).toBe(2);
    expect(percentileOf([1, 2, 3, 4], 0.9)).toBe(4);
    expect(percentileOf(Array.from({ length: 10 }, (_unused, index) => index + 1), 0.9)).toBe(9);
  });

  test("of nothing is refused, not a zero", () => {
    expect(() => percentileOf([], 0.5)).toThrow("at least one value");
  });
});

describe("the fold of one day and stage", () => {
  test("keeps a repeated row rather than deciding for a reader which of two to believe", () => {
    const [only, ...more] = foldOf([row({ fetch_ms: 900, extract_ms: 1400, summarize_ms: 62000 }), row({ fetch_ms: 900, extract_ms: 1400, summarize_ms: 62000 })]);

    expect(more).toEqual([]);
    expect(only).toMatchObject({ items: 2, failed: 0, timed: 2, max_ms: 64300, sum_ms: 128600 });
  });

  test("says a group that timed nothing timed nothing, and never says zero", () => {
    const [only] = foldOf([row({ stage: "plan", outcome: "failed" })]);

    expect(only).toMatchObject({ stage: "plan", items: 1, failed: 1, timed: 0, p50_ms: null, p90_ms: null, max_ms: null, sum_ms: null });
  });

  test("adds the three clocks of a row, takes the one clock of an item that stopped at fetch, and does not time a row with none", () => {
    const [only] = foldOf([
      row({ fetch_ms: 10, extract_ms: 20, summarize_ms: 30 }), row({ fetch_ms: 5 }), row({ summarize_ms: 0 }), row({}),
    ]);

    // Three rows were timed, at 60, 5 and 0 milliseconds; the fourth carries no clock at all.
    expect(only).toMatchObject({ items: 4, timed: 3, p50_ms: 5, p90_ms: 60, max_ms: 60, sum_ms: 65 });
  });

  test("counts every outcome that is not ok as a failure", () => {
    const [only] = foldOf([row({}), row({ outcome: "failed" }), row({ outcome: "failed" })]);

    expect(only).toMatchObject({ items: 3, failed: 2 });
  });

  // A median and a ninetieth percentile are columns of the summary row, so a group big enough to tell them from their
  // neighbours says which rank each one is.
  test.each<[number, number, number]>([[4, 2, 4], [10, 5, 9], [100, 50, 90]])(
    "a group of %d rows says its median is the row at rank %d and its ninetieth percentile the row at rank %d", (size, median, ninetieth) => {
      const [only] = foldOf(Array.from({ length: size }, (_unused, index) => row({ fetch_ms: index + 1 })));

      expect(only).toMatchObject({ items: size, timed: size, p50_ms: median, p90_ms: ninetieth, max_ms: size });
    },
  );
});

describe("the fold of a month", () => {
  test("reads down the days and then down the funnel, and never down the alphabet", () => {
    const folded = foldOf([
      row({ date: "2026-08-17", stage: "plan" }), row({ stage: "summarize" }), row({ stage: "plan" }), row({ stage: "publish" }),
      row({ date: "2026-08-17", stage: "publish" }), row({ stage: "extract" }), row({ stage: "fetch" }),
    ]);

    expect(folded.map(each => `${each.date} ${each.stage}`)).toEqual([
      "2026-08-04 plan", "2026-08-04 fetch", "2026-08-04 extract", "2026-08-04 summarize", "2026-08-04 publish",
      "2026-08-17 plan", "2026-08-17 publish",
    ]);
  });

  test("loses no total: each day and stage says what an independent count of the rows says", () => {
    const rows = ["2026-03-04", "2026-03-17", "2026-03-30"].flatMap((day, index) => Array.from({ length: 40 }, (_unused, number) => censusRow({
      day, run: 1 + (number % 2), number: index * 100 + number, stage: (["plan", "fetch", "extract", "summarize", "publish"] as const)[number % 5] ?? "plan",
    })));

    const folded = foldOf(rows);

    const expected = totalsOf(rows);
    expect(folded.length).toBe(expected.size);
    for (const each of folded) expect([each.items, each.failed, each.sum_ms ?? 0]).toEqual([...(expected.get(`${each.date} ${each.stage}`) ?? [])]);
  });

  test("holds none of the rows it has counted, only the totals", async () => {
    const fold = createItemHealthFold();
    const counted = (() => {
      const refs: WeakRef<object>[] = [];
      for (let number = 0; number < 200; number += 1) {
        const each = censusRow({ day: "2026-03-04", number, stage: "publish" });
        fold.add(each);
        refs.push(new WeakRef(each));
      }
      return refs;
    })();

    // A weak reference keeps its target alive until the job that made it ends, so the collection comes after a turn.
    await Bun.sleep(0);
    Bun.gc(true);

    expect(counted.filter(ref => ref.deref() !== undefined)).toHaveLength(0);
    expect(fold.finish()).toHaveLength(1);
  });
});
