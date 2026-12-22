/** Does a pass start from what a ledger's indexes name and the raw days its listing has seen, inside the budget? */
import { afterAll, describe, expect, test } from "bun:test";
import { OverBudgetError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import { compactIndexPathsOf } from "../src/name-ledger-folders";
import { readLedgerRecord } from "../src/read-ledger-record";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { buildRecordRow, fileRecord, packRecord } from "./write-gardener-record";

afterAll(removeCheckouts);

const FOLDERS = { name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] } as const;
const OWNED = ["state/raw/gardener", "state/compact/gardener"];
const emit = (): void => {};

describe("what a pass holds as it starts", () => {
  test("the entries its indexes name, their marks and the raw days a task named before it", async () => {
    const root = await makeCheckout();
    await packRecord(root, { period: "daily", covers: "2026-09-20", rows: [buildRecordRow("2026-09-20")] });
    await fileRecord(root, "2026-09-22");
    const listing = await FileListing.fromDisk(root, OWNED, { paths: [...compactIndexPathsOf(FOLDERS), "state/raw/gardener/2026/09/22"] });

    const record = await readLedgerRecord({ repoRoot: root, listing, ledger: "gardener", folders: FOLDERS, emit });

    expect(record.entry("daily", "2026-09-20")).toMatchObject({ rows: 1, state: "packed" });
    expect(record.marks).toEqual({ daily: "2026-09-20", monthly: null, yearly: null });
    expect([record.rawDays, record.rawDaysListed]).toEqual([["2026-09-22"], 1]);
    // The commit lacks the monthly and yearly indexes, so writing the daily one writes all three.
    record.markIndex("daily");
    expect(record.indexesToWrite()).toEqual(["yearly", "monthly", "daily"]);
  });

  test("indexes too large for what is left of the budget are refused with nothing downloaded", async () => {
    const asked: string[] = [];
    const listing = FileListing.fromCommit({
      repoRoot: await makeCheckout(), folders: OWNED, githubSizes: new Map(), paths: compactIndexPathsOf(FOLDERS), budget: 100,
      entries: [{ path: "state/compact/gardener/index/daily.json", blob: "1".repeat(40), size: 101 }],
      widen: async entries => { asked.push(...entries); },
    });

    await expect(readLedgerRecord({ repoRoot: listing.repoRoot, listing, ledger: "gardener", folders: FOLDERS, emit }))
      .rejects.toBeInstanceOf(OverBudgetError);
    expect(asked).toEqual([]);
  });
});
