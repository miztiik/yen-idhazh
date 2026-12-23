/** Which periods does one planner day step take for its raw days and new days, and which raw day does no period take? */
import { expect, test } from "bun:test";
import { planPlannerWork, type PlanPlannerInput } from "../src/plan-planner-work";

const MARKS = { daily: "2026-10-20", monthly: "2026-09", yearly: "2025" } as const;

const plan = (input: Partial<PlanPlannerInput>) => planPlannerWork({
  rawDays: [], days: [], marks: MARKS, monthlyEntries: new Set(["2026-09"]), yearlyEntries: new Set(["2025"]),
  isWritten: () => false, ...input,
});

test("takes a reopened month first, then a waiting raw day by its coarsest holder, then the new days, each once", () => {
  expect(plan({
    rawDays: ["2025-03-01", "2026-09-15", "2026-09-16", "2026-10-02", "2026-10-22"],
    days: ["2026-10-21", "2026-10-22"],
  })).toEqual({
    status: "planned",
    items: [
      { period: "monthly", covers: "2026-09", reopened: true },
      { period: "yearly", covers: "2025", reopened: false },
      { period: "daily", covers: "2026-10-02", reopened: false },
      { period: "daily", covers: "2026-10-21", reopened: false },
      { period: "daily", covers: "2026-10-22", reopened: false },
    ],
  });
});

test("takes nothing when a raw day sits in a closed month that no month or year entry holds", () => {
  expect(plan({ rawDays: ["2026-09-15", "2026-08-05"], days: ["2026-10-21"] })).toEqual({ status: "refused", day: "2026-08-05" });
  expect(plan({ days: ["2026-08-05"] })).toEqual({ status: "refused", day: "2026-08-05" });
});

test("passes over a period this pass has already written", () => {
  const written = new Set(["monthly 2026-09", "daily 2026-10-02"]);
  expect(plan({
    rawDays: ["2026-09-15", "2026-10-02"], days: ["2026-10-21"], isWritten: (period, covers) => written.has(`${period} ${covers}`),
  })).toEqual({ status: "planned", items: [{ period: "daily", covers: "2026-10-21", reopened: false }] });
});
