/** How does a compaction wake rebuild an absent index from the files of its periods, and when does it leave the ledger for a person? */
import { afterEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, readFile, rm } from "node:fs/promises";
import { ManualActionError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import type { LedgerPeriod } from "../src/name-ledger-folders";
import { daysFromTo } from "../src/name-utc-periods";
import { removeCheckouts } from "./make-checkout";
import { dataOf } from "./record-gardener-events";
import {
  INDEX_PATHS, OWNS, at, emptyPeriod, indexPathOf, makeCompactionCheckout, readIndex, wakeCompaction, writeCompactIndex,
} from "./wake-compaction";
import { buildRecordRow, fileRecord, packRecord } from "./write-gardener-record";

const PRUNES_YEARS = { daily_keep_days: 45, monthly_keep_days: 93, yearly_keep_months: 36, yearly_prune_enable: true };
const dayFile = (day: string): string => `state/compact/gardener/daily/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8)}.parquet`;
const rebuilt = (...covers: string[]) => covers.map(subject => ({ note: "index-rebuilt" as const, subject }));
const coversOf = async (root: string, period: LedgerPeriod) => (await readIndex(root, period)).entries.map(entry => entry.covers);
const packOne = (root: string, period: LedgerPeriod, covers: string, on: string) => packRecord(root, { period, covers, rows: [buildRecordRow(on)] });

afterEach(removeCheckouts);

describe("an index absent from a packed ledger", () => {
  test("a lost daily index is written again exactly as it was, and no day is packed again", async () => {
    const root = await makeCompactionCheckout();
    await fileRecord(root, "2026-09-20");
    await fileRecord(root, "2026-09-21");
    const when = { today: "2026-09-23" };
    await wakeCompaction(root, {}, when);
    const written = [indexPathOf("daily"), dayFile("2026-09-20"), dayFile("2026-09-21")];
    const asWritten = await Promise.all(written.map(path => readFile(at(root, path))));
    await rm(at(root, indexPathOf("daily")));

    const { pass, listing } = await wakeCompaction(root, {}, when);

    expect(pass).toMatchObject({ recovered: rebuilt("2026-09-20", "2026-09-21"), taken: [], written: [indexPathOf("daily")], stopped_because: "exhausted" });
    // The record compares with the indexes as they were read, so a rebuilt entry counts as packed.
    expect(pass.periods?.days_packed).toEqual(["2026-09-20", "2026-09-21"]);
    expect(await Promise.all(written.map(path => readFile(at(root, path))))).toEqual(asWritten);
    // A rebuild names one folder a year, however many days it looks at.
    expect(listing.settled({ written: [], deleted: [] }).named.filter(path => path.startsWith("state/compact/gardener/daily/")))
      .toEqual(["state/compact/gardener/daily/2026"]);
  });

  test("a lost monthly index is rebuilt from the month files, each entry read off its footer", async () => {
    const root = await makeCompactionCheckout();
    const month = await packOne(root, "monthly", "2026-08", "2026-08-15");
    await writeCompactIndex(root, "daily", daysFromTo("2026-09-01", "2026-10-18").map(emptyPeriod));
    await writeCompactIndex(root, "yearly", []);
    await rm(at(root, indexPathOf("monthly")));

    const { pass } = await wakeCompaction(root, {}, { today: "2026-10-20" });

    expect(pass).toMatchObject({ recovered: rebuilt("2026-08"), taken: [], written: [indexPathOf("monthly")] });
    expect(pass.periods).toMatchObject({ months_closed: ["2026-08"], monthly_mark: "2026-08", daily_mark: "2026-10-18" });
    const bytes = await readFile(at(root, month));
    expect((await readIndex(root, "monthly")).entries).toMatchObject([
      { covers: "2026-08", rows: 1, bytes: bytes.length, file_sha256: createHash("sha256").update(bytes).digest("hex"), state: "packed" },
    ]);
  });

  test("a rebuilt daily index starts after the month the rebuilt monthly index reaches", async () => {
    const root = await makeCompactionCheckout();
    await packOne(root, "monthly", "2026-08", "2026-08-15");
    await packOne(root, "daily", "2026-08-31", "2026-08-31");
    await packOne(root, "daily", "2026-10-18", "2026-10-18");
    await writeCompactIndex(root, "yearly", []);
    await rm(at(root, indexPathOf("monthly")));
    await rm(at(root, indexPathOf("daily")));

    const { pass } = await wakeCompaction(root, {}, { today: "2026-10-20" });

    expect(pass).toMatchObject({ written: [indexPathOf("monthly"), indexPathOf("daily")] });
    expect(pass.recovered.filter(one => one.note === "index-rebuilt")).toEqual(rebuilt("2026-08", "2026-10-18"));
    expect(await coversOf(root, "daily")).toEqual(["2026-10-18"]);
  });

  test("a rebuild across New Year names the folder of each year its days fall in", async () => {
    const root = await makeCompactionCheckout();
    const days = ["2026-12-31", "2027-01-01", "2027-01-02"];
    for (const day of days) await packOne(root, "daily", day, day);
    await writeCompactIndex(root, "monthly", []);
    await writeCompactIndex(root, "yearly", []);
    await rm(at(root, indexPathOf("daily")));

    const { pass, listing } = await wakeCompaction(root, {}, { today: "2027-01-04" });

    expect(pass.recovered).toEqual(rebuilt(...days));
    expect(listing.settled({ written: [], deleted: [] }).named.filter(path => path.startsWith("state/compact/gardener/daily/")))
      .toEqual(["state/compact/gardener/daily/2026", "state/compact/gardener/daily/2027"]);
  });

  test("a rebuilt monthly index takes no month of a year that already expired", async () => {
    const root = await makeCompactionCheckout();
    await packOne(root, "monthly", "2026-12", "2026-12-15");
    await packOne(root, "monthly", "2027-01", "2027-01-15");
    await writeCompactIndex(root, "yearly", [], "2026");
    await writeCompactIndex(root, "daily", daysFromTo("2027-02-01", "2027-03-30").map(emptyPeriod));
    await rm(at(root, indexPathOf("monthly")));

    const { pass } = await wakeCompaction(root, {}, { today: "2027-04-01" });

    expect(pass.recovered).toEqual(rebuilt("2027-01"));
    expect(await coversOf(root, "monthly")).toEqual(["2027-01"]);
  });

  test("a range a person names that reaches past the look-back widens what a rebuild takes", async () => {
    const root = await makeCompactionCheckout();
    await packOne(root, "daily", "2026-05-20", "2026-05-20");
    await packOne(root, "daily", "2026-09-20", "2026-09-20");
    await writeCompactIndex(root, "monthly", []);
    await writeCompactIndex(root, "yearly", []);
    await rm(at(root, indexPathOf("daily")));

    // No month is old enough to close, so only the rebuild writes the daily index.
    const { pass } = await wakeCompaction(root, { daily_keep_days: 200 }, { today: "2026-09-23", operator_range: ["2026-05", "2026-05"] });

    expect(pass.recovered.filter(one => one.note === "index-rebuilt")).toEqual(rebuilt("2026-05-20", "2026-09-20"));
    expect(await coversOf(root, "daily")).toEqual(["2026-05-20", "2026-09-20"]);
  });

  test("a ledger that keeps its years rebuilds a lost yearly index from the year files", async () => {
    const root = await makeCompactionCheckout();
    await packOne(root, "yearly", "2026", "2026-06-15");
    await writeCompactIndex(root, "monthly", [emptyPeriod("2027-02")]);
    await writeCompactIndex(root, "daily", daysFromTo("2027-03-01", "2027-04-29").map(emptyPeriod));
    await rm(at(root, indexPathOf("yearly")));

    const { pass } = await wakeCompaction(root, { monthly_keep_days: 93 }, { today: "2027-05-01" });

    expect(pass).toMatchObject({ recovered: rebuilt("2026"), taken: [], written: [indexPathOf("yearly")] });
    expect(pass.periods).toMatchObject({ years_packed: ["2026"], yearly_mark: "2026" });
  });

  test("a ledger that expires years and lost its yearly index is left for a person", async () => {
    const root = await makeCompactionCheckout();
    await writeCompactIndex(root, "monthly", [emptyPeriod("2029-10")]);
    await writeCompactIndex(root, "daily", [emptyPeriod("2029-12-30")]);

    const wake = wakeCompaction(root, PRUNES_YEARS, { today: "2030-01-01" });

    await expect(wake).rejects.toBeInstanceOf(ManualActionError);
    await expect(wake).rejects.toThrow(`${indexPathOf("yearly")} is missing from a packed ledger with yearly_prune_enable`);
    expect(existsSync(at(root, indexPathOf("yearly")))).toBe(false);
  });

  test("a file in a day's place that says it is another day stops the rebuild, and no index is written", async () => {
    const root = await makeCompactionCheckout();
    await fileRecord(root, "2026-09-20");
    await wakeCompaction(root, {}, { today: "2026-09-23" });
    await copyFile(at(root, dayFile("2026-09-20")), at(root, dayFile("2026-09-21")));
    await rm(at(root, indexPathOf("daily")));

    const wake = wakeCompaction(root, {}, { today: "2026-09-23" });

    await expect(wake).rejects.toBeInstanceOf(ManualActionError);
    await expect(wake).rejects.toThrow("sits where the gardener daily file for 2026-09-21 goes");
    expect(existsSync(at(root, indexPathOf("daily")))).toBe(false);
  });

  test("files to rebuild from that are past the shard's whole budget leave the ledger as it was", async () => {
    const root = await makeCompactionCheckout();
    const held = new Map([[dayFile("2026-08-31"), 600], [dayFile("2026-09-01"), 500]]);
    const listing = FileListing.fromCommit({
      repoRoot: root, folders: OWNS, githubSizes: new Map(), budget: 1000, paths: INDEX_PATHS, entries: [],
      lister: async () => held, widen: async () => { throw new Error("nothing may be fetched"); },
    });

    const { pass, events } = await wakeCompaction(root, {}, { today: "2026-10-20", listing, owned_folders: OWNS });

    expect(pass).toMatchObject({
      seen: 0, taken: [], written: [], stopped_because: "failed", resume_from: "state/compact/gardener/index", fault: "manual-action", periods: null,
    });
    expect(dataOf(events, "gardener_download_over_budget")).toMatchObject({ severity: "error", needed_bytes: 1100 });
    expect(existsSync(at(root, indexPathOf("daily")))).toBe(false);
  });

  test("a ledger never packed reads no period file, and one that expires years writes all three indexes at once", async () => {
    const root = await makeCompactionCheckout();

    const { pass, listing } = await wakeCompaction(root, PRUNES_YEARS, { today: "2030-01-01" });

    expect(pass).toMatchObject({ recovered: [], written: (["yearly", "monthly", "daily"] as const).map(indexPathOf) });
    expect(listing.settled({ written: [], deleted: [] }).named.filter(path => /^state\/compact\/gardener\/(daily|monthly|yearly)\//.test(path)))
      .toEqual([]);
  });
});
