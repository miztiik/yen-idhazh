/** Does a step take the longest run of periods whose fetch fits the bytes, the time and the writer's size it has left, and stop at the first that does not? */
import { describe, expect, test } from "bun:test";
import { createDownloadOverBudgetData } from "../src/create-download-over-budget-data";
import { fitPeriodsToBudgets } from "../src/fit-periods-to-budgets";
import type { Budgets, PeriodNeeds } from "../src/fit-periods-to-budgets";
import { BYTES_PER_MEGABYTE } from "../src/read-download-budget";

const MB = BYTES_PER_MEGABYTE;
const NONE: Budgets = { bytes: null, time: null, maxCells: null };
const bytes = (room: number, whole = MB): Budgets => ({ ...NONE, bytes: { room, whole } });

// What fetching each period brings that the checkout lacks: file name and size.
const files = (held: Record<string, Record<string, number>>) => (period: string): PeriodNeeds => ({
  lacking: new Map(Object.entries(held[period] ?? {})), cost: null,
});

describe("the bytes of a step", () => {
  // The first three cases are the Python `fit_to_budget` cases: the sizes are the listing's, and the budget is one MiB.
  test("fit the periods whose files fit, and stop at the first that does not: 800,000 bytes fit and 1,200,000 do not", () => {
    const needs = files({ "2026-09-20": { a: 400_000 }, "2026-09-21": { b: 400_000 }, "2026-09-22": { c: 400_000 } });

    const fitted = fitPeriodsToBudgets(["2026-09-20", "2026-09-21", "2026-09-22", "2026-09-23"], needs, bytes(MB));

    expect(fitted.fits).toEqual(["2026-09-20", "2026-09-21"]);
    expect(fitted.over).toEqual({
      budget: "bytes", stop: { because: "ceiling", resume_from: "2026-09-22", fault: null }, needed: 400_000, room: MB, whole: MB,
    });
  });

  test("count a file two periods fetch once", () => {
    const shared = files({ "2026-09-20": { month: 900_000 }, "2026-09-21": { month: 900_000 } });

    expect(fitPeriodsToBudgets(["2026-09-20", "2026-09-21"], shared, bytes(MB))).toEqual({ fits: ["2026-09-20", "2026-09-21"], over: null });
  });

  test("a period larger than the whole budget fails by name, and says a person must raise it", () => {
    const fitted = fitPeriodsToBudgets(["2026-09-20"], files({ "2026-09-20": { a: MB + 1 } }), bytes(MB));

    expect(fitted.fits).toEqual([]);
    expect(fitted.over).toEqual({
      budget: "bytes", stop: { because: "failed", resume_from: "2026-09-20", fault: "manual-action" }, needed: MB + 1, room: MB, whole: MB,
    });
  });

  test("a period that fits a whole budget but not what is left of it waits for a later wake, however little is left", () => {
    const needs = files({ "2026-09-20": { a: 600_000 }, "2026-09-21": { b: 100 } });

    expect(fitPeriodsToBudgets(["2026-09-20", "2026-09-21"], needs, bytes(500_000)).over?.stop).toEqual({ because: "ceiling", resume_from: "2026-09-20", fault: null });
    expect(fitPeriodsToBudgets(["2026-09-20"], needs, bytes(0)).over?.stop.because).toBe("ceiling");
  });

  test("a period exactly the size of what is left fits, and one byte more does not", () => {
    const needs = files({ "2026-09-20": { a: 500 } });

    expect(fitPeriodsToBudgets(["2026-09-20"], needs, bytes(500)).over).toBeNull();
    expect(fitPeriodsToBudgets(["2026-09-20"], needs, bytes(499)).over?.stop.because).toBe("ceiling");
  });

  test("a period that brings nothing fits whatever is left, even nothing", () => {
    expect(fitPeriodsToBudgets(["2026-09-20", "2026-09-21"], files({}), bytes(0))).toEqual({ fits: ["2026-09-20", "2026-09-21"], over: null });
    expect(fitPeriodsToBudgets(["2026-09-20"], files({}), bytes(-5)).over).toBeNull();
  });

  test("count a file again by the size the later period lists it with, as the union of what is held and what is brought", () => {
    const needs = files({ "2026-09-20": { a: 100 }, "2026-09-21": { a: 150 } });

    expect(fitPeriodsToBudgets(["2026-09-20", "2026-09-21"], needs, bytes(150)).over).toBeNull();
    expect(fitPeriodsToBudgets(["2026-09-20", "2026-09-21"], needs, bytes(149)).over?.stop.resume_from).toBe("2026-09-21");
  });

  test("with no budget every period fits, and none is asked about its files at all", () => {
    let asked = 0;

    const fitted = fitPeriodsToBudgets(["a", "b"], () => { asked += 1; return { lacking: new Map([["f", 1e12]]), cost: null }; }, NONE);

    expect(fitted).toEqual({ fits: ["a", "b"], over: null });
    expect(asked).toBe(0);
  });

  test("no period after the one that stops the run is asked about", () => {
    const asked: string[] = [];

    fitPeriodsToBudgets(["a", "b", "c"], period => { asked.push(period); return { lacking: new Map([[period, 600]]), cost: null }; }, bytes(1000));

    expect(asked).toEqual(["a", "b"]);
  });
});

describe("the time of a step", () => {
  const costing = (milliseconds: number, cells = 0) => (_period: string): PeriodNeeds => ({ lacking: new Map(), cost: { cells, milliseconds } });
  const time = (left: number, whole = 720_000): Budgets => ({ ...NONE, time: { left, whole } });

  test("is spent period by period, and the step stops at the first whose estimate does not fit what is left", () => {
    const fitted = fitPeriodsToBudgets(["a", "b", "c"], costing(4_000), time(10_000));

    expect(fitted.fits).toEqual(["a", "b"]);
    expect(fitted.over).toEqual({ budget: "time", stop: { because: "ceiling", resume_from: "c", fault: null }, needed: 4_000, room: 10_000, whole: 720_000 });
  });

  test("fits a run that spends exactly what is left", () => {
    expect(fitPeriodsToBudgets(["a", "b"], costing(5_000), time(10_000)).over).toBeNull();
    expect(fitPeriodsToBudgets(["a", "b"], costing(5_001), time(10_000)).fits).toEqual(["a"]);
  });

  test("fails a period whose estimate alone is more than the whole budget, because no wake could take it", () => {
    const fitted = fitPeriodsToBudgets(["a"], costing(800_000), time(720_000));

    expect(fitted.over?.stop).toEqual({ because: "failed", resume_from: "a", fault: "manual-action" });
  });

  test("a period of unknown cost spends no time and is never refused for it", () => {
    const fitted = fitPeriodsToBudgets(["a", "b"], period => ({ lacking: new Map(), cost: period === "a" ? null : { cells: 0, milliseconds: 10 } }), time(5));

    expect(fitted.fits).toEqual(["a"]);
  });
});

describe("the size of a write", () => {
  const writing = (cells: number) => (_period: string): PeriodNeeds => ({ lacking: new Map(), cost: { cells, milliseconds: 1 } });
  const capped = (maxCells: number): Budgets => ({ ...NONE, maxCells });

  test("fails a period that writes more cells than the writer takes, before any is read", () => {
    const fitted = fitPeriodsToBudgets(["a"], writing(1_001), capped(1_000));

    expect(fitted).toEqual({
      fits: [], over: { budget: "cells", stop: { because: "failed", resume_from: "a", fault: "manual-action" }, needed: 1_001, room: 1_000, whole: 1_000 },
    });
  });

  test("fits a period exactly at the cap, and counts each period's cells on their own, not together", () => {
    expect(fitPeriodsToBudgets(["a", "b", "c"], writing(1_000), capped(1_000))).toEqual({ fits: ["a", "b", "c"], over: null });
  });
});

describe("when more than one budget ends the run at the same period", () => {
  const both = (_period: string): PeriodNeeds => ({ lacking: new Map([["f", 600]]), cost: { cells: 5, milliseconds: 9_000 } });

  test("a budget the period can never fit beats one it only waits for", () => {
    const budgets: Budgets = { bytes: { room: 100, whole: 1_000 }, time: { left: 100, whole: 5_000 }, maxCells: null };

    expect(fitPeriodsToBudgets(["p"], both, budgets).over?.budget).toBe("time");
    expect(fitPeriodsToBudgets(["p"], both, budgets).over?.stop.because).toBe("failed");
  });

  test("the cells fail before the bytes and the time, and the bytes are named before the time when both only wait", () => {
    const waits: Budgets = { bytes: { room: 100, whole: 1_000 }, time: { left: 100, whole: 50_000 }, maxCells: null };

    expect(fitPeriodsToBudgets(["p"], both, waits).over?.budget).toBe("bytes");
    expect(fitPeriodsToBudgets(["p"], both, { ...waits, maxCells: 1 }).over?.budget).toBe("cells");
  });
});

describe("what the event says of a download that stopped a step", () => {
  const stopped = (needed: number, whole = MB) => {
    const fitted = fitPeriodsToBudgets(["2026-09-20"], files({ "2026-09-20": { a: needed } }), bytes(MB, whole));
    if (fitted.over === null) throw new Error("the period fitted");
    return fitted.over;
  };

  test("is an error, with the sizes as bytes and the budget in whole megabytes, when no later wake could take the period", () => {
    expect(createDownloadOverBudgetData("visual-prunes", stopped(MB + 1))).toEqual({
      severity: "error", ledger: "visual-prunes", resume_from: "2026-09-20", needed_bytes: MB + 1, room_bytes: MB, max_downloaded_mb: 1, stopped_because: "failed",
    });
  });

  test("is information when a later wake has room, and the whole budget counts only its whole megabytes", () => {
    expect(createDownloadOverBudgetData("visual-prunes", stopped(2 * MB, 3 * MB + 100))).toMatchObject({
      severity: "info", needed_bytes: 2 * MB, max_downloaded_mb: 3, stopped_because: "ceiling",
    });
  });

  test("is not made for a budget of time or of cells, which have no such event", () => {
    const over = fitPeriodsToBudgets(["a"], () => ({ lacking: new Map(), cost: { cells: 9, milliseconds: 1 } }), { ...NONE, maxCells: 1 }).over;
    if (over === null) throw new Error("the period fitted");

    expect(() => createDownloadOverBudgetData("visual-prunes", over)).toThrow("only a download");
  });
});
