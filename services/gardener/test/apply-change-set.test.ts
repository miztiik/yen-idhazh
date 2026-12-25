/** Does a pass's apply place staged files and index bytes before it deletes, and clear the day folders it empties? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseCompactIndex } from "@idhazh/ledger-file-writer";
import { addIndexWrites } from "../src/add-index-writes";
import { applyChangeSet } from "../src/apply-change-set";
import { ChangeSet } from "../src/declare-change-set";
import { LedgerRecord } from "../src/declare-ledger-record";
import { makeCheckout, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const RAW = "state/raw/seen/2026/09/01/one.parquet";
const FOLDERS = { name: "seen", grain: "raw-and-compact", prefix: ["seen"] } as const;

describe("apply a change set", () => {
  test("places the staged day and the indexes, deletes the raw file and drops its empty day folders", async () => {
    const root = await makeCheckout({ [RAW]: "raw", "backend/var/staged.parquet": "packed" });
    const record = new LedgerRecord({
      entries: { daily: new Map(), monthly: new Map(), yearly: new Map() }, indexed: new Set(), expiredThrough: null,
    });
    record.put("daily", { covers: "2026-09-01", rows: 1, bytes: 6, state: "packed", lost_days: [], set_aside: 0 });
    record.markIndex("daily");
    const changes = new ChangeSet();
    changes.write("state/compact/seen/daily/2026/09/01.parquet", { staged: "backend/var/staged.parquet" });
    changes.delete(RAW, 3);
    addIndexWrites({ changes, record, folders: FOLDERS, ledger: "seen" });

    expect(changes.writes.map(write => write.path)).toEqual([
      "state/compact/seen/daily/2026/09/01.parquet",
      "state/compact/seen/index/yearly.json",
      "state/compact/seen/index/monthly.json",
      "state/compact/seen/index/daily.json",
    ]);
    await applyChangeSet(root, changes);

    expect(await readFile(join(root, "state/compact/seen/daily/2026/09/01.parquet"), "utf8")).toBe("packed");
    const daily = parseCompactIndex(await readFile(join(root, "state/compact/seen/index/daily.json")), { ledger: "seen", period: "daily" });
    expect(daily.entries.map(entry => entry.covers)).toEqual(["2026-09-01"]);
    expect([existsSync(join(root, RAW)), existsSync(join(root, "state/raw/seen/2026")), existsSync(join(root, "state/raw/seen"))])
      .toEqual([false, false, true]);
  });

  test("a write that fails leaves every file a delete names", async () => {
    const root = await makeCheckout({ [RAW]: "raw" });
    const changes = new ChangeSet();
    changes.delete(RAW, 3);
    changes.write("state/compact/seen/daily/2026/09/01.parquet", { staged: "backend/var/never-written.parquet" });

    await expect(applyChangeSet(root, changes)).rejects.toThrow();
    expect(existsSync(join(root, RAW))).toBe(true);
  });
});
