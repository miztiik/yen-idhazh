/** Does the record say, for a pass that ran its steps, what it took, wrote, freed and saw, how it ended, and which periods it did? */
import { describe, expect, test } from "bun:test";
import { PeriodsTakenSchema } from "@idhazh/common-contracts";
import type { PeriodsTaken, Recovery } from "@idhazh/common-contracts";
import { createCompactionPass, createPeriodsTaken } from "../src/create-compaction-pass";
import type { CompactionPassInput, PeriodsTakenInput } from "../src/create-compaction-pass";
import type { PeriodEntries, PeriodEntry } from "../src/declare-period-entries";
import { stopAtCeiling, stopForFault } from "../src/declare-compaction-stop";
import type { TaskContext } from "../src/declare-task-context";
import { FileListing } from "../src/list-task-files";
import { rowOfPass } from "../src/row-of-pass";
import { buildRetentionPolicy } from "./build-task-context";

const packed = (covers: string, rows = 1, extra: Partial<PeriodEntry> = {}): PeriodEntry => ({
  covers, rows, bytes: rows * 10, state: "packed", lost_days: [], set_aside: 0, ...extra,
});
const quiet = (covers: string, state: "empty" | "lost" = "empty", extra: Partial<PeriodEntry> = {}): PeriodEntry => ({
  covers, rows: 0, bytes: 0, state, lost_days: [], set_aside: 0, ...extra,
});
const held = (daily: PeriodEntry[] = [], monthly: PeriodEntry[] = [], yearly: PeriodEntry[] = []): PeriodEntries => ({
  daily: new Map(daily.map(entry => [entry.covers, entry])), monthly: new Map(monthly.map(entry => [entry.covers, entry])),
  yearly: new Map(yearly.map(entry => [entry.covers, entry])),
});
const NO_MARKS = { daily: null, monthly: null, yearly: null };

const taken = (before: PeriodEntries, after: PeriodEntries, changes: Partial<PeriodsTakenInput> = {}): PeriodsTaken => {
  const periods = createPeriodsTaken({ before, after, expiredYears: [], setAsidePaths: [], marks: NO_MARKS, ...changes });
  return PeriodsTakenSchema.parse(periods);
};

const NOTHING_TAKEN: PeriodsTaken = {
  days_packed: [], days_retaken: [], months_closed: [], years_packed: [], years_expired: [], months_dropped: [], raw_days_dropped: [], empty_periods: [],
  lost_days: [], set_aside_paths: [], daily_mark: null, monthly_mark: null, yearly_mark: null,
};

describe("the periods a pass took, compared with the indexes it read", () => {
  test("are none when no entry changed, and the marks are where the pass ended", () => {
    const same = held([packed("2026-09-12")], [packed("2026-08")], [quiet("2025")]);

    expect(taken(same, same)).toEqual(NOTHING_TAKEN);
    expect(taken(same, same, { marks: { daily: "2026-09-12", monthly: "2026-08", yearly: "2025" } })).toMatchObject({
      daily_mark: "2026-09-12", monthly_mark: "2026-08", yearly_mark: "2025",
    });
  });

  test("list a new packed day as packed, a packed day written again as taken again, and an entry put back unchanged as neither", () => {
    const before = held([packed("2026-09-11"), packed("2026-09-12")]);
    const after = held([packed("2026-09-11"), packed("2026-09-12", 2), packed("2026-09-13")]);

    const took = taken(before, after);

    expect([took.days_packed, took.days_retaken]).toEqual([["2026-09-13"], ["2026-09-12"]]);
  });

  test("list a day with no row as empty, and a day that could not be recovered as lost, and neither as packed", () => {
    const took = taken(held(), held([packed("2026-09-13"), quiet("2026-09-14"), quiet("2026-09-15", "lost")]));

    expect([took.days_packed, took.empty_periods, took.lost_days]).toEqual([["2026-09-13"], ["2026-09-14"], ["2026-09-15"]]);
  });

  test("count a day recorded without a file that is packed again as taken again, whatever its state before, and not as new", () => {
    const took = taken(held([quiet("2026-09-15", "lost"), quiet("2026-09-16")]), held([packed("2026-09-15", 2), packed("2026-09-16", 1)]));

    expect([took.days_packed, took.days_retaken, took.lost_days]).toEqual([[], ["2026-09-15", "2026-09-16"], []]);
  });

  test("count an entry that changed only in its file digest or the files set aside as written again", () => {
    const before = held([packed("2026-09-12"), packed("2026-09-13")]);
    const after = held([packed("2026-09-12", 1, { file_sha256: "b".repeat(64) }), packed("2026-09-13", 1, { set_aside: 2 })]);

    expect(taken(before, after).days_retaken).toEqual(["2026-09-12", "2026-09-13"]);
  });

  test("see a digest left out and a digest of null as the same entry", () => {
    const left = packed("2026-09-12");
    const none = { ...left, file_sha256: null };

    expect(taken(held([left]), held([none])).days_retaken).toEqual([]);
  });

  test("list a month closed with its lost days, and say nothing of the days it took out of the daily index", () => {
    const before = held([packed("2026-08-01"), quiet("2026-08-02")]);
    const after = held([], [packed("2026-08", 1, { lost_days: ["2026-08-30"] })]);

    const took = taken(before, after);

    expect([took.months_closed, took.lost_days, took.days_packed, took.days_retaken]).toEqual([["2026-08"], ["2026-08-30"], [], []]);
  });

  test("list a month with no row as empty with the days it lost, and the days of every period once, ascending", () => {
    const after = held([quiet("2026-09-15", "lost")], [quiet("2026-07", "empty", { lost_days: ["2026-07-02", "2026-07-01"].sort() })], [packed("2025", 1, { lost_days: ["2025-03-04"] })]);

    const took = taken(held(), after);

    expect(took.empty_periods).toEqual(["2026-07"]);
    expect(took.lost_days).toEqual(["2025-03-04", "2026-07-01", "2026-07-02", "2026-09-15"]);
  });

  test("list a day a month entry newly lists as lost, and not one it listed before", () => {
    const before = held([], [packed("2026-08", 1, { lost_days: ["2026-08-30"] })]);
    const after = held([], [packed("2026-08", 2, { lost_days: ["2026-08-30", "2026-08-31"] })]);

    const took = taken(before, after);

    expect([took.lost_days, took.months_closed]).toEqual([["2026-08-31"], []]);
  });

  test("list a year packed, and the days it newly lists as lost, in the order the months and the year were met", () => {
    const after = held([], [], [packed("2026", 5, { lost_days: ["2026-03-04"] })]);

    const took = taken(held([], [packed("2026-03")]), after);

    expect([took.years_packed, took.lost_days, took.months_closed]).toEqual([["2026"], ["2026-03-04"], []]);
  });

  test("list the empty periods of a day first, then a month, then a year, each oldest first", () => {
    const after = held([quiet("2026-09-14"), quiet("2026-09-13")], [quiet("2026-07")], [quiet("2025")]);

    expect(taken(held(), after).empty_periods).toEqual(["2026-09-13", "2026-09-14", "2026-07", "2025"]);
  });

  test("keep the expired years and the files set aside as the steps recorded them, copied and not shared", () => {
    const expired = ["2023", "2024"];
    const paths = ["state/raw/visual-prunes/2026/09/13/a.parquet"];

    const took = taken(held(), held(), { expiredYears: expired, setAsidePaths: paths });

    expect([took.years_expired, took.set_aside_paths]).toEqual([expired, paths]);
    expect(took.years_expired).not.toBe(expired);
    expect(took.set_aside_paths).not.toBe(paths);
  });

  test("drop no month and no raw day, which a declaration that keeps every month never does", () => {
    const took = taken(held(), held([packed("2026-09-13")]));

    expect([took.months_dropped, took.raw_days_dropped]).toEqual([[], []]);
  });
});

const EMPTY_PASS: CompactionPassInput = {
  ledger: "visual-prunes", dryRun: false, operatorRange: null, newestDueDay: "2026-10-02", writes: [], deletes: [], rawDaysListed: 0, looked: [],
  stops: [], recovered: [], idleOutcome: "not-due", periods: NOTHING_TAKEN, treeEntries: held(),
};
const pass = (changes: Partial<CompactionPassInput> = {}) => createCompactionPass({ ...EMPTY_PASS, ...changes });

describe("the pass a compaction hands the shard", () => {
  test("of a wake that found nothing to do says so: nothing taken, the pass ran out, and the idle word as chosen", () => {
    expect(pass({ idleOutcome: "empty" })).toEqual({
      collection: "visual-prunes", since: null, until: "2026-10-02", ceiling: null, dry_run: false, seen: 0, selected: 0, taken: [], written: [], bytes_freed: 0,
      stopped_because: "exhausted", resume_from: null, appended: [], handled_through: null, fault: null, recovered: [], idle_outcome: "empty", pages_read: null,
      periods: NOTHING_TAKEN, stored_bytes: 0,
    });
  });

  test("names the ledger, and the days a range spans as its window, or the newest due day when none is named", () => {
    expect(pass({ operatorRange: ["2026-09", "2026-10"] })).toMatchObject({ collection: "visual-prunes", since: "2026-09-01", until: "2026-10-31" });
    expect(pass({ operatorRange: ["2028-02", "2028-02"] })).toMatchObject({ since: "2028-02-01", until: "2028-02-29" });
    expect(pass({ newestDueDay: "2026-11-05" })).toMatchObject({ since: null, until: "2026-11-05" });
  });

  test("takes each deleted file once, in the order decided, and writes each file once, in the order decided", () => {
    const made = pass({
      deletes: [{ path: "b", weight: 5 }, { path: "a", weight: 7 }, { path: "b", weight: 0 }], writes: ["z", "y", "z", "x"],
    });

    expect([made.taken, made.written, made.selected]).toEqual([["b", "a"], ["z", "y", "x"], 2]);
  });

  test("frees what the deletes free, and a file moved aside, which keeps its bytes in git, frees none", () => {
    const made = pass({ deletes: [{ path: "state/raw/x/old.parquet", weight: 0 }, { path: "state/raw/x/a.parquet", weight: 120 }, { path: "state/raw/x/b.parquet", weight: 30 }] });

    expect(made.bytes_freed).toBe(150);
  });

  test("sees every raw day folder listed and every file read or weighed, a file once however often it was looked at", () => {
    expect(pass({ rawDaysListed: 3, looked: ["a", "b", "a", "c"] }).seen).toBe(6);
    expect(pass({ rawDaysListed: 0, looked: new Set(["a"]) }).seen).toBe(1);
  });

  test("ends on the first defect, else the first cause outside the code, else the first budget", () => {
    const stops = [stopAtCeiling("2026-09-20"), stopForFault("2026", "range-starts-late"), stopForFault("2026-09-13", "manual-action")];

    expect(pass({ stops })).toMatchObject({ stopped_because: "failed", resume_from: "2026-09-13", fault: "manual-action" });
    expect(pass({ stops: stops.slice(0, 2) })).toMatchObject({ stopped_because: "deferred", resume_from: "2026", fault: "range-starts-late" });
    expect(pass({ stops: stops.slice(0, 1) })).toMatchObject({ stopped_because: "ceiling", resume_from: "2026-09-20", fault: null });
  });

  test("carries a dry run, what it recovered and what it did, as it was handed", () => {
    const recovered: Recovery[] = [{ note: "index-rebuilt", subject: "2026-08" }, { note: "set-aside", subject: "2026-09-13" }];
    const periods = { ...NOTHING_TAKEN, days_packed: ["2026-09-13"] };

    const made = pass({ dryRun: true, recovered, periods });

    expect([made.dry_run, made.recovered, made.periods]).toEqual([true, recovered, periods]);
  });

  test("is a pass the record accepts, whichever way it ended", async () => {
    const context: TaskContext = {
      repo_root: "unused", today: "2026-10-04", policy: buildRetentionPolicy(), run_id: "2026-10-04-18012345678", attempt: 1, job: "run-tasks", shard: 0,
      git_sha: "a".repeat(40), owned_folders: [], listing: await FileListing.fromPaths("unused", [], { folders: [] }), first_ledger_year: "2026",
      operator_range: null, period_range: null, time_left_ms: () => null,
    };
    const input = { task: "compact-visual-prunes", context, durationMs: 10, workEndedAt: "2026-10-04T00:40:00Z", downloadedBytes: 0 } as const;
    const ended = [
      pass(),
      pass({ stops: [stopAtCeiling("2026-10-01")], deletes: [{ path: "a", weight: 1 }], writes: ["b"], looked: ["a"] }),
      pass({ stops: [stopForFault("2026", "range-starts-late")] }),
      pass({ stops: [stopForFault("2026-09-13", "manual-action")], deletes: [{ path: "a", weight: 1 }], looked: ["a"] }),
    ];

    for (const made of ended) {
      const row = rowOfPass(made, input);

      expect([row.stopped_because, row.resume_from, row.fault, row.deleted]).toEqual([made.stopped_because, made.resume_from, made.fault, made.taken.length]);
    }
  });
});
