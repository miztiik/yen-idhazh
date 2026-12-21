/** Does each walk over a listing's names answer what a walk over the disk would, strays included, and refuse what it refuses? */
import { afterAll, describe, expect, test } from "bun:test";
import { PathNotNamedError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import {
  compactFile, datedDays, filesNamed, heldMonths, measureDays, measureTree, monthFiles, oldestVisual, rawDays, visualsOlderThan,
} from "../src/read-named-trees";
import { compactPathOf, foldersOf, rawRootOf } from "../src/name-ledger-folders";
import type { LedgerFolders } from "../src/name-ledger-folders";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

// Every file holds its own name, so sizes differ.
const plant = (names: string[]) => makeCheckout(Object.fromEntries(names.map(name => [name, name])));
const listingOf = async (root: string, folder: string) => FileListing.fromDisk(root, [folder], { paths: [folder] });
const itemHealth: LedgerFolders = foldersOf({ name: "item-health", grain: "raw-and-compact", prefix: "item-health", publish_to_data_explorer: false });

describe("the periods a task named", () => {
  test("a walk covers only the days a wake named, and the root as a whole is refused", async () => {
    const root = await plant(["state/a-day-tree/2026/09/01/a.jsonl", "state/a-day-tree/2026/09/02/b.jsonl", "state/a-day-tree/2026/09/03/c.jsonl"]);
    const named = await FileListing.fromDisk(root, ["state/a-day-tree"], { paths: ["state/a-day-tree/2026/09/01", "state/a-day-tree/2026/09/03"] });

    expect(filesNamed(named, "state/a-day-tree", ".jsonl")).toEqual(["state/a-day-tree/2026/09/01/a.jsonl", "state/a-day-tree/2026/09/03/c.jsonl"]);
    expect(() => named.filesUnder("state/a-day-tree")).toThrow(PathNotNamedError);
  });

  test("every file under a tree, or every one with a suffix, comes in the order of its segments", async () => {
    const root = await plant(["state/traces/2026/09/01/0001-0.jsonl", "state/traces/2026/09/01/notes.txt", "state/traces/2026/08/31/0002-0.jsonl", "state/traces/loose.jsonl", "state/traces/2026-x/a.jsonl"]);
    const listing = await listingOf(root, "state/traces");

    // By segment, as a walk of the disk meets them: a folder named 2026 comes before one named 2026-x, though as plain text "2026-x" sorts first.
    expect(filesNamed(listing, "state/traces", ".jsonl")).toEqual([
      "state/traces/2026/08/31/0002-0.jsonl", "state/traces/2026/09/01/0001-0.jsonl", "state/traces/2026-x/a.jsonl", "state/traces/loose.jsonl",
    ]);
    expect(filesNamed(listing, "state/traces")).toHaveLength(5);
  });
});

const PUBLISHED = [
  "index.html", "assets/app.js", "2026/10/19/digest.json", "2026/10/19/ai-0001.json", "2026/10/19/ai-0002.json", "2026/10/20/ai-0003.json",
  "2026/10/20/charts/ai-0009.json", "2026/10/21/run.json", "2027/11/15/ai-0005.json", "2027/11/15/digest.json",
];
const published = (names: string[] = []) => plant([...PUBLISHED, ...names].map(name => `frontend/public/digest/${name}`));
const DIGEST = "frontend/public/digest";
const DAYS = ["2026-10-19", "2026-10-20", "2026-10-21", "2027-11-15"];

describe("a published day tree", () => {
  test("lists each named day's folder with the files directly inside it, and leaves out a day that holds none", async () => {
    const listing = await listingOf(await published(["2026/10/22/charts/ai-0010.json"]), DIGEST);

    const days = datedDays(listing, DIGEST, [...DAYS, "2026-10-22", "2026-10-23"]);

    expect(days.map(day => [day.published, day.folder])).toEqual(DAYS.map(day => [day, `${DIGEST}/${day.replaceAll("-", "/")}`]));
    expect(days.find(day => day.published === "2026-10-20")?.files).toEqual([`${DIGEST}/2026/10/20/ai-0003.json`]);
  });

  test.each([
    ["clean", []], ["a month that is no month", ["2026/13/01/ai-0001.json"]], ["a day that is no day", ["2026/10/32/ai-0001.json"]],
    ["a file where a month belongs", ["2026/notes.txt"]], ["a stray in a year the days never open", ["2028/xx/01/ai-0001.json"]],
  ])("is not disturbed by a stray: %s", async (_label, strays) => {
    const listing = await listingOf(await published(strays), DIGEST);

    expect(datedDays(listing, DIGEST, DAYS).map(day => day.published)).toEqual(DAYS);
  });

  test("a day nobody named is refused, never answered as empty", async () => {
    const listing = await FileListing.fromDisk(await published(), [DIGEST], { paths: [`${DIGEST}/2026/10/19`] });

    expect(() => datedDays(listing, DIGEST, ["2026-10-20"])).toThrow(PathNotNamedError);
  });

  test.each<[string, string[]]>([
    ["2026-10-20", ["2026/10/19/ai-0001.json", "2026/10/19/ai-0002.json"]],
    ["2028-01-01", ["2026/10/19/ai-0001.json", "2026/10/19/ai-0002.json", "2026/10/20/ai-0003.json", "2027/11/15/ai-0005.json"]],
  ])("the pictures of the days before %s are the files named for an item, and no other", async (limit, pictures) => {
    const listing = await listingOf(await published(), DIGEST);

    expect(visualsOlderThan(listing, DIGEST, DAYS.filter(day => day < limit))).toEqual(pictures.map(name => `${DIGEST}/${name}`));
  });

  test("the oldest picture is the day if it holds one, leaving out what a pass just deleted", async () => {
    const listing = await listingOf(await published(), DIGEST);
    const first = `${DIGEST}/2026/10/19/ai-0001.json`;
    const second = `${DIGEST}/2026/10/19/ai-0002.json`;

    expect(oldestVisual(listing, DIGEST, "2026-10-19")).toBe("2026-10-19");
    expect(oldestVisual(listing, DIGEST, "2026-10-21")).toBeNull();
    // The listing was read before the pass, so it still names what the pass took.
    expect(oldestVisual(listing, DIGEST, "2026-10-19", [first])).toBe("2026-10-19");
    expect(oldestVisual(listing, DIGEST, "2026-10-19", [first, second])).toBeNull();
  });

  test("weighs a tree, and says which of its top-level children weigh it", async () => {
    const listing = await listingOf(await published(), DIGEST);

    const weight = measureTree(listing, DIGEST);

    expect(weight.files).toBe(PUBLISHED.length);
    expect(weight.bytes_used).toBe(PUBLISHED.reduce((sum, name) => sum + `${DIGEST}/${name}`.length, 0));
    expect(weight.by_directory["2026"]).toBe(PUBLISHED.filter(name => name.startsWith("2026/")).reduce((sum, name) => sum + `${DIGEST}/${name}`.length, 0));
    expect(Object.keys(weight.by_directory).sort()).toEqual(["2026", "2027", "assets", "index.html"]);
    expect(Object.values(weight.by_directory).reduce((sum, bytes) => sum + bytes, 0)).toBe(weight.bytes_used);
  });

  test("weighs the bytes in named days, every file inside each day included", async () => {
    const listing = await listingOf(await published(), DIGEST);
    const inDay = (day: string) => PUBLISHED.filter(name => name.startsWith(day)).reduce((sum, name) => sum + `${DIGEST}/${name}`.length, 0);

    expect(measureDays(listing, DIGEST, ["2026-10-20", "2026-10-19", "2026-10-20"])).toBe(inDay("2026/10/19") + inDay("2026/10/20"));
  });
});

describe("month files", () => {
  test("are the `<YYYY-MM><suffix>` files directly inside a folder, oldest first, and nothing else", async () => {
    const root = await plant(["state/item-health-summary/2026-09.csv", "state/item-health-summary/2026-08.csv", "state/item-health-summary/notes.csv", "state/item-health-summary/2026-13.csv", "state/item-health-summary/2026-09.json", "state/item-health-summary/older/2026-07.csv"]);
    const listing = await listingOf(root, "state/item-health-summary");
    const folder = "state/item-health-summary";

    expect(monthFiles(listing, folder, ".csv", ["2026-09", "2026-08", "2026-08"])).toEqual([`${folder}/2026-08.csv`, `${folder}/2026-09.csv`]);
    expect(monthFiles(listing, folder, ".json", ["2026-08", "2026-09"])).toEqual([`${folder}/2026-09.json`]);
    // A name that is no month is left alone, and so is a month nothing holds.
    expect(monthFiles(listing, folder, ".csv", ["2026-13", "2026-07"])).toEqual([]);
  });
});

describe("a ledger's raw days", () => {
  const RAW = ["2026/09/29/a.parquet", "2026/09/29/b.parquet", "2026/09/30/c.parquet", "2026/10/01/deeper/d.parquet", "junk.txt", "2026/09/stray.parquet"];
  const rawListing = async () => {
    const raw = rawRootOf(itemHealth);
    return { raw, listing: await listingOf(await plant(RAW.map(name => `${raw}/${name}`)), raw) };
  };

  test("are the UTC days that hold something, oldest first, and a name that is no day is said once", async () => {
    const { raw, listing } = await rawListing();
    const recorder = recordGardenerEvents();

    expect(rawDays(listing, itemHealth, recorder.emit)).toEqual(["2026-09-29", "2026-09-30", "2026-10-01"]);

    expect(recorder.events().map(event => event.data)).toEqual([
      { severity: "warning", path: `${raw}/2026/09/stray.parquet` }, { severity: "warning", path: `${raw}/junk.txt` },
    ]);
  });

  test("can be read over some months' folders alone, each one a step named", async () => {
    const { listing } = await rawListing();
    const recorder = recordGardenerEvents();

    expect(rawDays(listing, itemHealth, recorder.emit, { months: ["2026-09"] })).toEqual(["2026-09-29", "2026-09-30"]);
    expect(dataOf(recorder.events(), "gardener_raw_file_skipped").path).toContain("stray.parquet");
  });

  test("never builds a path from a month that is no month", async () => {
    const { listing } = await rawListing();

    expect(() => rawDays(listing, itemHealth, recordGardenerEvents().emit, { months: ["2026/../09"] })).toThrow("real YYYY-MM");
  });

  test("a day written as another script's numerals, or a day of the wrong width, is not a day", async () => {
    const raw = rawRootOf(itemHealth);
    const root = await plant([`${raw}/\u0662\u0660\u0662\u0666/09/29/a.parquet`, `${raw}/2026/9/29/a.parquet`, `${raw}/2026/09/29/a.parquet`]);
    const recorder = recordGardenerEvents();

    expect(rawDays(await listingOf(root, raw), itemHealth, recorder.emit)).toEqual(["2026-09-29"]);
    expect(recorder.events()).toHaveLength(2);
  });
});

describe("a ledger's compact files", () => {
  test("a compact file is found by the name its period gives, whichever format wrote it", async () => {
    const daily = compactPathOf(itemHealth, "daily", "2026-09-01");
    const asJson = compactPathOf(itemHealth, "monthly", "2026-08", "json");
    const root = await plant([daily, asJson]);
    const listing = await FileListing.fromDisk(root, ["state/compact/item-health"], { paths: ["state/compact/item-health"] });

    expect(compactFile(listing, itemHealth, "daily", "2026-09-01")).toBe(daily);
    expect(compactFile(listing, itemHealth, "daily", "2026-09-02")).toBeNull();
    expect(compactFile(listing, itemHealth, "monthly", "2026-08")).toBe(asJson);
    expect(() => compactFile(listing, itemHealth, "monthly", "2026-08-01")).toThrow("is not a monthly period");
  });

  test("the months a ledger holds are the ones its compact files and raw folders name: a year only in a year file, a month only in a month file, in day files, in raw days", async () => {
    const compact = [compactPathOf(itemHealth, "yearly", "2025"), compactPathOf(itemHealth, "monthly", "2026-07"), compactPathOf(itemHealth, "daily", "2026-08-01"), compactPathOf(itemHealth, "daily", "2026-08-02")];
    const raw = rawRootOf(itemHealth);
    const root = await plant([...compact, `${raw}/2026/09/29/a.parquet`]);
    const listing = await FileListing.fromDisk(root, [raw, "state/compact/item-health"], { paths: [raw, "state/compact/item-health"] });

    expect(heldMonths(listing, itemHealth, recordGardenerEvents().emit)).toEqual([
      ...Array.from({ length: 12 }, (_unused, index) => `2025-${String(index + 1).padStart(2, "0")}`), "2026-07", "2026-08", "2026-09",
    ]);
  });

  test("a compact name that is no period, or sits at the wrong depth, names no month", async () => {
    const root = await plant([
      "state/compact/item-health/daily/2026/09/notes.txt", "state/compact/item-health/daily/2026/09/old/01.parquet", "state/compact/item-health/monthly/2026/readme.md",
      "state/compact/item-health/yearly/2026/notes.parquet", compactPathOf(itemHealth, "monthly", "2026-07"),
    ]);
    const listing = await FileListing.fromDisk(root, ["state/compact/item-health", rawRootOf(itemHealth)], { paths: ["state/compact/item-health", rawRootOf(itemHealth)] });

    expect(heldMonths(listing, itemHealth, recordGardenerEvents().emit)).toEqual(["2026-07"]);
  });
});
