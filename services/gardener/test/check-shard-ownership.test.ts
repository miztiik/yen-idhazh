/** Does a shard hold each task to the folders it owns, every report to a fresh file of the wake's day, and its record to the one place a record may sit? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { checkRecordFiled, checkTaskWrites } from "../src/check-shard-ownership";
import { createPass } from "../src/declare-task-pass";
import type { PassFields } from "../src/declare-task-pass";
import { foldersOf } from "../src/name-ledger-folders";
import { COMMITTED_CONFIG } from "./build-shard-garden";

const catalog = parseLedgerCatalog(JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")));
const TODAY = "2026-09-27";
const FILE_ID = "01234567-89ab-8def-8123-456789abcdef";
const REPORT_ROOT = "state/raw/visual-prunes";
const report = (day: string, id = FILE_ID, container = "parquet"): string => `${REPORT_ROOT}/${day.replaceAll("-", "/")}/${id}.${container}`;

function pass(changes: Partial<PassFields> = {}) {
  return createPass({
    collection: "state/mine", since: null, until: null, ceiling: null, dry_run: false, seen: 0, selected: 0, taken: [], bytes_freed: 0,
    stopped_because: "exhausted", resume_from: null, ...changes,
  });
}

const writes = (changes: Partial<PassFields>, rest: { kind?: "retention" | "collection"; appendsTo?: string[] } = {}) => checkTaskWrites({
  task: "mine", kind: rest.kind ?? "retention", pass: pass(changes), owned: ["state/mine"], appendsTo: rest.appendsTo ?? [], catalog, today: TODAY,
});

describe("a task is held to the folders it owns", () => {
  test("a pass that took and wrote only inside its folders is clean, whole folders compared and never string prefixes", () => {
    expect(writes({ taken: ["state/mine/a.txt", "state/mine/2026/09/19/b.txt"], written: ["state/mine/summary"] })).toBeNull();
    expect(writes({ taken: ["state/mine-too/a.txt"] })).toEqual({ id: "path-not-owned", task: "mine", path: "state/mine-too/a.txt" });
  });

  test("the first path outside is the one named, whether it was taken or written, and the order is what was taken, then what was written", () => {
    expect(writes({ taken: ["state/mine/a.txt", "state/neighbour/b.txt", "state/other/c.txt"] })).toEqual({
      id: "path-not-owned", task: "mine", path: "state/neighbour/b.txt",
    });
    expect(writes({ taken: ["state/other/c.txt"], written: ["state/neighbour/d.txt"] })?.path).toBe("state/other/c.txt");
    expect(writes({ written: ["state/neighbour/d.txt"] })?.path).toBe("state/neighbour/d.txt");
  });

  test("a dry run is held to it too, because the check is over what was selected", () => {
    expect(writes({ dry_run: true, taken: ["state/neighbour/b.txt"] })?.id).toBe("path-not-owned");
  });

  test.each([
    ["a way up and back down", "state/mine/../neighbour/x.txt"],
    ["an absolute path", "/etc/passwd"],
    ["a drive letter", "C:/state/mine/x.txt"],
    ["a backslash", "state\\mine\\x.txt"],
    ["a path with a space", "state/mine/a b.txt"],
    ["a path with a line break", "state/mine/a\nb.txt"],
  ])("%s is malformed, and is not quoted", (_label, path) => {
    expect(writes({ taken: [path] })).toEqual({ id: "path-malformed", task: "mine", path: null });
  });

  test("a path inside the repository's own folder is malformed even where it sits under a folder the task owns, and is named because it is spelt in the closed grammar", () => {
    expect(writes({ taken: ["state/mine/.git/config"] })).toEqual({ id: "path-malformed", task: "mine", path: "state/mine/.git/config" });
    expect(writes({ written: [".git/config"] })).toEqual({ id: "path-malformed", task: "mine", path: ".git/config" });
  });

  test("a collection task is held on what it wrote alone: what it takes lives on GitHub, and its ids are no paths", () => {
    expect(writes({ taken: ["32869125768", "32869125769"] }, { kind: "collection" })).toBeNull();
    expect(writes({ taken: ["32869125768"], written: ["state/neighbour/x.txt"] }, { kind: "collection" })?.id).toBe("path-not-owned");
    expect(writes({ taken: ["32869125768"] })?.id).toBe("path-not-owned");
  });
});

describe("a report a task files through the ledger door", () => {
  const appends = { appendsTo: ["visual-prunes"] };

  test("is a fresh raw file of a ledger the task appends to, under the wake's day", () => {
    expect(writes({ appended: [report(TODAY)] }, appends)).toBeNull();
  });

  test.each([
    ["a ledger the declaration never names", { appended: [report(TODAY)] }, {}],
    ["yesterday's day", { appended: [report("2026-09-26")] }, appends],
    ["a day that is no day", { appended: [report("2026-02-30")] }, appends],
    ["another container", { appended: [report(TODAY, FILE_ID, "csv")] }, appends],
    ["a file id in capitals, which names the same file another way", { appended: [report(TODAY, FILE_ID.toUpperCase())] }, appends],
    ["a file inside a folder of the day", { appended: [`${report(TODAY).replace(`/${FILE_ID}.parquet`, "")}/more/${FILE_ID}.parquet`] }, appends],
    ["a file of a folder the declaration owns", { appended: ["state/mine/2026/09/27/x.parquet"] }, appends],
    ["a path that leaves the checkout", { appended: [`${REPORT_ROOT}/../../../x`] }, appends],
  ])("is refused as outside the day when it is %s", (_label, changes, rest) => {
    const check = writes(changes, rest);

    expect(check?.id).toBe("append-outside-day");
    expect(check?.task).toBe("mine");
  });

  test("a ledger whose files are not raw days holds no report, however its folder is spelt", () => {
    expect(writes({ appended: ["state/traces/2026/09/27/01234567-89ab-8def-8123-456789abcdef.parquet"] }, { appendsTo: ["traces"] })?.id).toBe("append-outside-day");
  });

  test("a report of any day passes as a write, which is how an old report a task also lists among its writes is read", () => {
    expect(writes({ written: [report("2026-09-26")] }, appends)).toBeNull();
    expect(writes({ written: [report("2026-09-26")] })?.id).toBe("path-not-owned");
  });
});

describe("the shard's record", () => {
  const folders = foldersOf(catalog.require("gardener"));
  const record = (path: string): PersistedLedgerFile => ({ path, file_id: FILE_ID, covers: TODAY, content_sha256: "0".repeat(64), row_count: 1 });
  const PLACE = `raw/gardener/2026/09/27/${FILE_ID}.parquet`;

  test("is one file, at the raw day folder of the Gardener's ledger recomputed from the day and the file's own id", () => {
    expect(checkRecordFiled([record(PLACE)], folders, TODAY)).toEqual({ check: null, path: `state/${PLACE}` });
  });

  test("is not filed when the writer filed no file, or more than one", () => {
    const refused = { check: { id: "record-not-filed", task: null, path: null }, path: null } as const;

    expect(checkRecordFiled([], folders, TODAY)).toEqual(refused);
    expect(checkRecordFiled([record(PLACE), record(PLACE)], folders, TODAY)).toEqual(refused);
  });

  test.each([
    ["another day", `raw/gardener/2026/09/26/${FILE_ID}.parquet`],
    ["another ledger", `raw/visual-prunes/2026/09/27/${FILE_ID}.parquet`],
    ["the compact tier", `compact/gardener/daily/2026/09/27/${FILE_ID}.parquet`],
    ["a file id that is not its own", "raw/gardener/2026/09/27/aaaaaaaa-89ab-8def-8123-456789abcdef.parquet"],
    ["another container", `raw/gardener/2026/09/27/${FILE_ID}.json`],
  ])("is misplaced in %s, and says where it went", (_label, path) => {
    expect(checkRecordFiled([record(path)], folders, TODAY)).toEqual({ check: { id: "record-misplaced", task: null, path: `state/${path}` }, path: null });
  });
});
