/** Does a pack cost what its rows and columns say, and never less than what a measured packing of real data took? */
import { describe, expect, test } from "bun:test";
import { ESTIMATED_MILLISECONDS_PER_PACK, estimatePackCost } from "../src/estimate-pack-cost";

describe("what packing a period is estimated to cost", () => {
  test("is the cells its entries hold, from their rows and the declared columns, and the time those cells take", () => {
    const cost = estimatePackCost([{ rows: 1_000 }, { rows: 500 }], 13);

    expect(cost.cells).toBe(19_500);
    expect(cost.milliseconds).toBeGreaterThan(ESTIMATED_MILLISECONDS_PER_PACK);
  });

  test("is the cost of a pack and no more for a period that holds no entry, as a day packed from raw files does", () => {
    expect(estimatePackCost([], 151)).toEqual({ cells: 0, milliseconds: ESTIMATED_MILLISECONDS_PER_PACK });
    expect(estimatePackCost([{ rows: 0 }], 151).cells).toBe(0);
  });

  test("grows with the rows and with the columns, and is the same however the entries are split", () => {
    const whole = estimatePackCost([{ rows: 3_000 }], 20);

    expect(estimatePackCost([{ rows: 1_000 }, { rows: 2_000 }], 20)).toEqual(whole);
    expect(estimatePackCost([{ rows: 3_000 }], 40).milliseconds).toBeGreaterThan(whole.milliseconds);
    expect(estimatePackCost([{ rows: 6_000 }], 20).milliseconds).toBeGreaterThan(whole.milliseconds);
  });

  test("takes the entries as any iterable, so a map's values are enough", () => {
    expect(estimatePackCost(new Map([["2026-09-01", { rows: 4 }]]).values(), 5).cells).toBe(20);
  });

  test("is not below what the slowest measured packing took: a 14,990-row, 151-column month took 151 s as a one-file year", () => {
    const cost = estimatePackCost([{ rows: 14_990 }], 151);

    expect(cost.cells).toBe(2_263_490);
    expect(cost.milliseconds).toBeGreaterThanOrEqual(151_000);
  });

  test("refuses a column count that is not a whole number of at least one, and rows that are not whole and non-negative", () => {
    expect(() => estimatePackCost([], 0)).toThrow("at least one column");
    expect(() => estimatePackCost([], 1.5)).toThrow("at least one column");
    expect(() => estimatePackCost([{ rows: -1 }], 3)).toThrow("whole number of rows");
    expect(() => estimatePackCost([{ rows: 2.5 }], 3)).toThrow("whole number of rows");
  });
});
