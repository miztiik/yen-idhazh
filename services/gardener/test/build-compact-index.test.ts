/** Does an index list a period with a file as an entry and one without as coverage, and write the bytes Python writes for the same periods? */
import { describe, expect, test } from "bun:test";
import { serializeCompactIndex } from "@idhazh/ledger-file-writer";
import { buildCompactIndex } from "../src/build-compact-index";
import type { BuildCompactIndexInput } from "../src/build-compact-index";
import type { PeriodEntry } from "../src/declare-period-entries";

const SHA = "a".repeat(64);
const packed = (covers: string, rows: number, bytes: number, extra: Partial<PeriodEntry> = {}): PeriodEntry => ({
  covers, rows, bytes, state: "packed", lost_days: [], set_aside: 0, ...extra,
});
const quiet = (covers: string, state: "empty" | "lost" = "empty", extra: Partial<PeriodEntry> = {}): PeriodEntry => ({
  covers, rows: 0, bytes: 0, state, lost_days: [], set_aside: 0, ...extra,
});
const index = (period: BuildCompactIndexInput["period"], entries: PeriodEntry[], expiredThrough: string | null = null) =>
  buildCompactIndex({ ledger: "visual-prunes", period, entries, expiredThrough });
const textOf = (built: ReturnType<typeof index>) => Buffer.from(serializeCompactIndex(built)).toString("ascii");

describe("an index's entries and coverage", () => {
  // The expected text of each case is what the Python `CompactIndex.to_json()` writes for the same periods.
  test("a monthly index lists a packed month as a file and a month with no file as coverage that keeps what it lost", () => {
    const built = index("monthly", [
      quiet("2026-07", "empty", { lost_days: ["2026-07-05", "2026-07-06"], set_aside: 2 }),
      packed("2026-08", 5, 1234, { file_sha256: SHA, lost_days: ["2026-08-31"], set_aside: 1 }),
      packed("2026-09", 1, 10),
    ]);

    expect(built.entries.map(entry => entry.covers)).toEqual(["2026-08", "2026-09"]);
    expect(built.coverage).toEqual([{ covers: "2026-07", state: "empty", lost_days: ["2026-07-05", "2026-07-06"], set_aside: 2 }]);
    expect(textOf(built)).toBe(
      '{\n  "coverage": [\n    {"covers": "2026-07","lost_days": ["2026-07-05","2026-07-06"],"set_aside": 2,"state": "empty"}\n  ],\n'
      + `  "entries": [\n    {"bytes": 1234,"covers": "2026-08","file_sha256": "${SHA}","lost_days": ["2026-08-31"],"rows": 5,"set_aside": 1},\n`
      + '    {"bytes": 10,"covers": "2026-09","rows": 1}\n  ],\n  "ledger": "visual-prunes",\n  "period": "monthly",\n  "version": "2026-11-25"\n}\n',
    );
  });

  test("a yearly index carries the year the expiry reached", () => {
    const built = index("yearly", [quiet("2026")], "2025");

    expect(built.expired_through).toBe("2025");
    expect(textOf(built)).toBe(
      '{\n  "coverage": [\n    {"covers": "2026","state": "empty"}\n  ],\n  "entries": [],\n  "expired_through": "2025",\n  "ledger": "visual-prunes",\n'
      + '  "period": "yearly",\n  "version": "2026-11-25"\n}\n',
    );
  });

  test("a daily index lists a lost day as coverage and a packed day with what was set aside as a file", () => {
    const built = index("daily", [quiet("2026-09-12", "lost"), packed("2026-09-13", 3, 900, { set_aside: 1 })]);

    expect(textOf(built)).toBe(
      '{\n  "coverage": [\n    {"covers": "2026-09-12","state": "lost"}\n  ],\n  "entries": [\n    {"bytes": 900,"covers": "2026-09-13","rows": 3,"set_aside": 1}\n  ],\n'
      + '  "ledger": "visual-prunes",\n  "period": "daily",\n  "version": "2026-11-25"\n}\n',
    );
  });

  test("an index with no period at all is the empty one a pass writes beside the others", () => {
    expect(textOf(index("daily", []))).toBe('{\n  "coverage": [],\n  "entries": [],\n  "ledger": "visual-prunes",\n  "period": "daily",\n  "version": "2026-11-25"\n}\n');
  });

  test("an entry that lists its file digest as null or leaves it out is one entry, with none written", () => {
    const left = index("daily", [packed("2026-09-13", 3, 900)]);
    const none = index("daily", [packed("2026-09-13", 3, 900, { file_sha256: null })]);

    expect(textOf(none)).toBe(textOf(left));
  });
});

describe("an index that would lie is refused", () => {
  test.each<[string, PeriodEntry]>([
    ["rows", quiet("2026-09-12", "empty", { rows: 1 })],
    ["bytes", quiet("2026-09-12", "empty", { bytes: 1 })],
    ["a file digest", quiet("2026-09-12", "empty", { file_sha256: SHA })],
  ])("a period with no file that carries %s", (_label, entry) => {
    expect(() => index("daily", [entry])).toThrow("a no-file period has file metadata");
  });

  test("periods out of order, or listed twice, and a month or year listed in a daily index", () => {
    expect(() => index("daily", [packed("2026-09-13", 1, 1), packed("2026-09-12", 1, 1)])).toThrow();
    expect(() => index("daily", [packed("2026-09-13", 1, 1), quiet("2026-09-13")])).toThrow();
    expect(() => index("daily", [packed("2026-09", 1, 1)])).toThrow();
    expect(() => index("yearly", [packed("2026-09", 1, 1)])).toThrow();
  });

  test("a lost month, lost days on a daily entry, and an expiry on any index but the yearly", () => {
    expect(() => index("monthly", [quiet("2026-09", "lost")])).toThrow();
    expect(() => index("daily", [packed("2026-09-13", 1, 1, { lost_days: ["2026-09-13"] })])).toThrow();
    expect(() => index("monthly", [], "2025")).toThrow();
  });

  test("a period at or before the year the expiry reached, and a lost day outside its month", () => {
    expect(() => index("yearly", [packed("2025", 1, 1)], "2025")).toThrow();
    expect(() => index("monthly", [packed("2026-09", 1, 1, { lost_days: ["2026-10-01"] })])).toThrow();
  });
});
