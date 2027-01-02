/** How do the passes a compaction runs for its trial roots read as the one pass the wake records? */
import { describe, expect, test } from "bun:test";
import { createPeriodsTaken } from "../src/create-compaction-pass";
import { createPass, type Pass, type PassFields } from "../src/declare-task-pass";
import { mergeRootPasses } from "../src/merge-root-passes";

const periodsOf = (changes: Partial<NonNullable<Pass["periods"]>>): NonNullable<Pass["periods"]> => ({
  days_packed: [], days_retaken: [], months_closed: [], years_packed: [], years_expired: [], months_dropped: [],
  raw_days_dropped: [], empty_periods: [], lost_days: [], set_aside_paths: [], daily_mark: null, monthly_mark: null, yearly_mark: null,
  ...changes,
});

const passOf = (changes: Partial<PassFields>): Pass => createPass({
  collection: "gardener", since: null, until: "2026-09-25", ceiling: null, dry_run: false, seen: 1, selected: 1, taken: [], bytes_freed: 1,
  stopped_because: "exhausted", resume_from: null, ...changes,
});

describe("the passes of a compaction's roots", () => {
  test("keep the first window and the last stop, add the counts up and name each path and period once", () => {
    const first = passOf({
      since: "2026-09-01", taken: ["a", "shared"], written: ["x"], appended: ["p"], handled_through: "2026-09-20",
      recovered: [{ note: "index-rebuilt", subject: "2026-09-01" }], pages_read: 2, stored_bytes: 4096,
      periods: periodsOf({ days_packed: ["2026-09-24"], daily_mark: "2026-09-25", monthly_mark: "2026-08" }),
    });
    const second = passOf({
      since: "2026-09-02", until: "2026-09-24", stopped_because: "ceiling", resume_from: "2026-09-23", taken: ["shared", "b"],
      written: ["y", "x"], appended: ["p"], recovered: [{ note: "index-rebuilt", subject: "2026-09-01" }], pages_read: 3,
      stored_bytes: 1024,
      periods: periodsOf({ days_packed: ["2026-09-23", "2026-09-24"], daily_mark: "2026-09-22", monthly_mark: null, yearly_mark: "2025" }),
    });

    expect(mergeRootPasses([first, second])).toEqual(passOf({
      since: "2026-09-01", until: "2026-09-25", stopped_because: "ceiling", resume_from: "2026-09-23", seen: 2, selected: 2,
      taken: ["a", "shared", "b"], written: ["x", "y"], appended: ["p"], bytes_freed: 2, handled_through: "2026-09-20",
      recovered: [{ note: "index-rebuilt", subject: "2026-09-01" }, { note: "index-rebuilt", subject: "2026-09-01" }], pages_read: 5,
      periods: periodsOf({ days_packed: ["2026-09-24", "2026-09-23"], daily_mark: "2026-09-25", monthly_mark: "2026-08", yearly_mark: "2025" }),
      stored_bytes: 5120,
    }));
  });

  test("count no pages or compact bytes when a root counted none, and keep periods only when the first root has them", () => {
    const counted = passOf({ pages_read: 2, stored_bytes: 4096, periods: createPeriodsTaken({
      before: { daily: new Map(), monthly: new Map(), yearly: new Map() },
      after: { daily: new Map(), monthly: new Map(), yearly: new Map() },
      expiredYears: [], setAsidePaths: [], marks: { daily: null, monthly: null, yearly: null },
    }) });
    const unmeasured = passOf({});

    expect([mergeRootPasses([counted, unmeasured]).pages_read, mergeRootPasses([counted, unmeasured]).periods])
      .toEqual([null, counted.periods]);
    expect(mergeRootPasses([counted, unmeasured]).stored_bytes).toBeNull();
    expect(mergeRootPasses([unmeasured, counted]).periods).toBeNull();
  });
});
