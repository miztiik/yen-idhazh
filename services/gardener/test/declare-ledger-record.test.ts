/** Does a ledger record work out each mark once, keep it moving forward only, and ask for every index a write needs? */
import { describe, expect, test } from "bun:test";
import type { PeriodEntry } from "../src/declare-period-entries";
import { LedgerRecord } from "../src/declare-ledger-record";

const packed = (covers: string): PeriodEntry => ({ covers, rows: 1, bytes: 10, state: "packed", lost_days: [], set_aside: 0 });
const entries = (daily: string[], monthly: string[] = [], yearly: string[] = []) => ({
  daily: new Map(daily.map(covers => [covers, packed(covers)])),
  monthly: new Map(monthly.map(covers => [covers, packed(covers)])),
  yearly: new Map(yearly.map(covers => [covers, packed(covers)])),
});

describe("a ledger record", () => {
  test("starts from the newest period each index names and moves a mark forward only", () => {
    const record = new LedgerRecord({ entries: entries(["2026-08-30", "2026-08-31"], ["2026-07"]), indexed: new Set(["daily", "monthly"]), expiredThrough: "2025" });
    expect(record.marks).toEqual({ daily: "2026-08-31", monthly: "2026-07", yearly: "2025" });

    record.advance("daily", "2026-08-05");
    expect(record.marks.daily).toBe("2026-08-31");
    record.advance("daily", "2026-09-02");
    expect(record.marks.daily).toBe("2026-09-02");
  });

  test("an index the commit lacked is written with the first one marked, yearly first", () => {
    const partial = new LedgerRecord({ entries: entries(["2026-09-01"]), indexed: new Set(["daily"]), expiredThrough: null });
    expect(partial.indexesToWrite()).toEqual([]);
    partial.markIndex("daily");
    expect(partial.indexesToWrite()).toEqual(["yearly", "monthly", "daily"]);

    const whole = new LedgerRecord({ entries: entries(["2026-09-01"]), indexed: new Set(["daily", "monthly", "yearly"]), expiredThrough: null });
    whole.markIndex("daily");
    expect(whole.indexesToWrite()).toEqual(["daily"]);
  });

  test("a snapshot keeps the entries it was taken with, and the raw days of each naming count", () => {
    const record = new LedgerRecord({ entries: entries([]), indexed: new Set(), expiredThrough: null });
    const before = record.entriesNow();
    record.put("daily", packed("2026-09-01"));
    expect([before.daily.size, record.entry("daily", "2026-09-01")?.rows]).toEqual([0, 1]);

    record.takeRawDays(["2026-09-03", "2026-09-01"]);
    record.takeRawDays(["2026-09-03"]);
    expect([record.rawDays, record.rawDaysListed]).toEqual([["2026-09-01", "2026-09-03"], 3]);
  });
});
