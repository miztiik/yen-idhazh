/** Does naming a step's folders take in the raw days of folders no step had named, and of no other? */
import { afterAll, describe, expect, test } from "bun:test";
import { LedgerRecord } from "../src/declare-ledger-record";
import { FileListing } from "../src/list-task-files";
import { compactIndexPathsOf, compactPathOf } from "../src/name-ledger-folders";
import { dayFilePathsOf, namePeriodPaths } from "../src/name-period-paths";
import { makeCheckout, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const FOLDERS = { name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] } as const;
const OWNED = ["state/raw/gardener", "state/compact/gardener"];
const emit = (): void => {};

describe("what a compaction step names", () => {
  test("a folder is read for its days the first time it is named, and any file in a day folder counts", async () => {
    const root = await makeCheckout({
      "state/raw/gardener/2026/08/30/a.parquet": "x",
      "state/raw/gardener/2026/09/21/b.parquet": "x",
      "state/raw/gardener/2026/09/22/notes.txt": "x",
    });
    const record = new LedgerRecord({ entries: { daily: new Map(), monthly: new Map(), yearly: new Map() }, indexed: new Set(), expiredThrough: null });
    const atWake = await FileListing.fromDisk(root, OWNED, { paths: compactIndexPathsOf(FOLDERS) });
    const days = ["2026-09-21", "2026-09-22", "2026-09-23"];

    const months = await namePeriodPaths({ listing: atWake, folders: FOLDERS, record, emit, months: ["2026-08"] });
    expect(record.rawDays).toEqual(["2026-08-30"]);
    const named = await namePeriodPaths({ listing: months, folders: FOLDERS, record, emit, days, paths: dayFilePathsOf(FOLDERS, days) });
    expect([record.rawDays, record.rawDaysListed]).toEqual([["2026-08-30", "2026-09-21", "2026-09-22"], 3]);
    // The day files were named too, so the listing can say the day is not packed.
    expect(named.holds(compactPathOf(FOLDERS, "daily", "2026-09-21"))).toBe(false);

    await namePeriodPaths({ listing: named, folders: FOLDERS, record, emit, days: ["2026-09-21"], months: ["2026-08"] });
    expect(record.rawDaysListed).toBe(3);
  });
});
