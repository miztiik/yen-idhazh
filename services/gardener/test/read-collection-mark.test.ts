/** Does a collection task find the day its last walk handled through in its own record, reading only the days it names and settling them the way the record is settled? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import type { CollectionTaskPolicy } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { TaskInputError } from "../src/declare-task-errors";
import { readCollectionMark } from "../src/read-collection-mark";
import { buildDeclaration } from "./build-gardener-config";
import { buildTaskContext } from "./build-task-context";
import { makeFolder, removeCheckouts } from "./make-checkout";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";
import { NO_MARK, buildRecordRow, fileRecord, packRecord, writeIndex } from "./write-gardener-record";

const COMMITTED_CONFIG = fileURLToPath(new URL("../../../config", import.meta.url));
const catalog = parseLedgerCatalog(JSON.parse(readFileSync(`${COMMITTED_CONFIG}/ledgers.json`, "utf8")));
const TODAY = "2026-10-04";
const FOLDERS = ["state/compact/gardener", "state/raw/gardener"];

afterEach(removeCheckouts);

function policyOf(changes: Record<string, unknown> = {}): CollectionTaskPolicy {
  const policy = TaskPolicySchema.parse(buildDeclaration("collection", "active", { collection: "workflow-runs", window: { unit: "days", value: 90 }, reads: FOLDERS, ...changes }));
  if (policy.kind !== "collection") throw new Error("a collection declaration");
  return policy;
}

async function markOf(root: string, changes: Record<string, unknown> = {}, folders: string[] = FOLDERS) {
  const policy = policyOf(changes);
  const context = await buildTaskContext(root, folders, [], { policy, today: TODAY });
  const { emit, events } = recordGardenerEvents();
  const mark = await readCollectionMark(context, policy, { catalog, emit });
  return { mark, events, context };
}

// A file the record holds that is no valid record, planted where the record's own files go.
async function plant(root: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, ...path.split("/"))), { recursive: true });
  await writeFile(join(root, ...path.split("/")), text);
}

describe("the mark of a task", () => {
  test("is the latest day a pass with the same dry_run handled through, of this task's own rows", async () => {
    // The latest day, not the newest row's: a day stays true once a pass has written it.
    const root = await makeFolder();
    await fileRecord(root, "2026-10-01", { handled_through: "2026-06-30" });
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-29" });
    await fileRecord(root, "2026-10-03", { handled_through: "2026-07-03", dry_run: false });
    await fileRecord(root, "2026-10-03", { handled_through: "2026-07-05", task: "workflow-artifacts" }, { run: 2 });

    expect((await markOf(root)).mark).toBe("2026-06-30");
    expect((await markOf(root, { dry_run: false })).mark).toBe("2026-07-03");
    expect((await markOf(root, { collection: "workflow-artifacts", window: { unit: "days", value: 30 } })).mark).toBe("2026-07-05");
  });

  test("passes over a row that carries no mark, because its task failed before its walk began", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-01", { handled_through: "2026-06-30" });
    await fileRecord(root, "2026-10-03", NO_MARK);

    expect((await markOf(root)).mark).toBe("2026-06-30");
  });

  test("is none when the record holds nothing, and nothing in the checkout was needed to say so", async () => {
    const root = await makeFolder();

    const { mark, events } = await markOf(root);

    expect(mark).toBeNull();
    expect(events()).toEqual([]);
  });

  test.each<[number, string | null]>([[7, null], [8, "2026-06-30"]])(
    "looks back %i UTC days, today included: a record of the 27th of September is read only from eight", async (lookback, found) => {
      // Seven UTC days ending 2026-10-04 start on 2026-09-28, so a record of 2026-09-27 is past them.
      const root = await makeFolder();
      await fileRecord(root, "2026-09-27", { handled_through: "2026-06-30" });

      expect((await markOf(root, { mark_lookback_days: lookback })).mark).toBe(found);
    },
  );

  test("reads today's own record, which an earlier pass of the same wake may have filed", async () => {
    const root = await makeFolder();
    await fileRecord(root, TODAY, { handled_through: "2026-07-01" });

    expect((await markOf(root)).mark).toBe("2026-07-01");
  });

  test("names only its own days, so no record outside them is listed or read", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-09-27", { handled_through: "2026-06-28" });
    const inside = await fileRecord(root, "2026-10-02", { handled_through: "2026-06-30" });

    const { mark, context } = await markOf(root);

    expect(mark).toBe("2026-06-30");
    expect(context.listing.listed()).toEqual(new Set([inside]));
    const days = ["2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04"];
    const ext = ["parquet", "json"];
    expect(new Set(context.listing.settled({ written: [], deleted: [] }).named)).toEqual(new Set([
      ...["daily", "monthly", "yearly"].map(period => `state/compact/gardener/index/${period}.json`),
      ...days.map(day => `state/raw/gardener/${day.replaceAll("-", "/")}`),
      ...days.flatMap(day => ext.map(suffix => `state/compact/gardener/daily/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}.${suffix}`)),
      ...["2026/09", "2026/10"].flatMap(month => ext.map(suffix => `state/compact/gardener/monthly/${month}.${suffix}`)),
      ...ext.map(suffix => `state/compact/gardener/yearly/2026/2026.${suffix}`),
    ]));
  });

  test("is refused by name for a task whose declaration reads no folder of the record", async () => {
    const root = await makeFolder();

    const refused = await markOf(root, {}, []).catch((error: unknown) => error);

    expect(refused).toBeInstanceOf(TaskInputError);
    expect((refused as Error).message).toContain("not under a folder this task owns or reads");
  });
});

describe("the days a compaction packed", () => {
  test("a day its daily file serves is read from that file, and its raw files are not read", async () => {
    const root = await makeFolder();
    await packRecord(root, { period: "daily", covers: "2026-10-02", rows: [buildRecordRow("2026-10-02", { handled_through: "2026-06-20" })] });
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-29" }, { run: 2 });

    expect((await markOf(root)).mark).toBe("2026-06-20");
  });

  test("a month its monthly file serves is read from that file, and only the rows filed under a day asked for count", async () => {
    // The 25th is outside the look-back and carries the largest mark: it is in the month's file and must not count.
    const root = await makeFolder();
    await packRecord(root, {
      period: "monthly", covers: "2026-09",
      rows: [buildRecordRow("2026-09-25", { handled_through: "2026-06-30" }), buildRecordRow("2026-09-29", { handled_through: "2026-06-10" })],
    });
    await fileRecord(root, "2026-09-29", { handled_through: "2026-06-29" }, { run: 2 });

    expect((await markOf(root)).mark).toBe("2026-06-10");
  });

  test("a year its yearly file serves is read from that file before any month, day or raw file", async () => {
    const root = await makeFolder();
    await packRecord(root, {
      period: "yearly", covers: "2026",
      rows: [buildRecordRow("2026-03-01", { handled_through: "2026-02-01" }), buildRecordRow("2026-10-02", { handled_through: "2026-06-05" })],
    });
    await packRecord(root, { period: "daily", covers: "2026-10-02", rows: [buildRecordRow("2026-10-02", { handled_through: "2026-06-30" }, 2)] });
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-29" }, { run: 3 });

    expect((await markOf(root)).mark).toBe("2026-06-05");
  });

  test("a day the index records empty is quiet: it reads nothing, and its raw files are not opened", async () => {
    const root = await makeFolder();
    await writeIndex(root, "daily", [], ["2026-10-03"]);
    await fileRecord(root, "2026-10-03", { handled_through: "2026-06-29" });

    expect((await markOf(root)).mark).toBeNull();
  });

  test("an index that names a file the commit does not hold reads as holding nothing, and says which file", async () => {
    const root = await makeFolder();
    await writeIndex(root, "daily", [{ covers: "2026-10-02", rows: 1, bytes: 10, state: "packed" }]);
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-29" });
    await fileRecord(root, "2026-10-03", { handled_through: "2026-06-12" });

    const { mark, events } = await markOf(root);

    expect(mark).toBe("2026-06-12");
    expect(dataOf(events(), "gardener_raw_file_skipped")).toEqual({ severity: "warning", path: "state/compact/gardener/daily/2026/10/02.parquet" });
  });

  test("a packed file filed in the JSON container is found by that name, and skipped as a container this build does not read", async () => {
    const root = await makeFolder();
    await writeIndex(root, "daily", [{ covers: "2026-10-02", rows: 1, bytes: 10, state: "packed" }]);
    await plant(root, "state/compact/gardener/daily/2026/10/02.json", "{}");

    const { mark, events } = await markOf(root);

    expect(mark).toBeNull();
    expect(dataOf(events(), "gardener_raw_file_skipped").path).toBe("state/compact/gardener/daily/2026/10/02.json");
  });
});

describe("a record this build cannot read", () => {
  test("an index that cannot be parsed reads as absent: its days are read from their raw files, and the index is said once as skipped", async () => {
    const root = await makeFolder();
    await plant(root, "state/compact/gardener/index/daily.json", "this is not an index");
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-30" });

    const { mark, events } = await markOf(root);

    expect(mark).toBe("2026-06-30");
    expect(dataOf(events(), "gardener_raw_file_skipped")).toEqual({ severity: "warning", path: "state/compact/gardener/index/daily.json" });
  });

  test("an index of another period or ledger, or of a version this build does not read, reads as absent", async () => {
    const root = await makeFolder();
    await writeIndex(root, "monthly", []);
    const text = await readFile(join(root, "state/compact/gardener/index/monthly.json"), "utf8");
    await plant(root, "state/compact/gardener/index/daily.json", text);
    await plant(root, "state/compact/gardener/index/yearly.json", text.replace("2026-11-25", "2026-01-01"));
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-30" });

    const { mark, events } = await markOf(root);

    expect(mark).toBe("2026-06-30");
    expect(events().map(event => event.type)).toEqual(["gardener_raw_file_skipped", "gardener_raw_file_skipped"]);
  });

  test("a raw file that cannot be read is skipped and said, and the day's other files still count", async () => {
    const root = await makeFolder();
    const bad = "state/raw/gardener/2026/10/02/00000000-0000-8000-8000-000000000000.parquet";
    await plant(root, bad, "this is not a parquet file");
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-30" });

    const { mark, events } = await markOf(root);

    expect(mark).toBe("2026-06-30");
    expect(dataOf(events(), "gardener_raw_file_skipped")).toEqual({ severity: "warning", path: bad });
  });

  test("a file in a day folder that is no record's name is skipped, not mistaken for one", async () => {
    const root = await makeFolder();
    await plant(root, "state/raw/gardener/2026/10/02/notes.txt", "a note");
    await fileRecord(root, "2026-10-02", { handled_through: "2026-06-30" });

    const { mark, events } = await markOf(root);

    expect(mark).toBe("2026-06-30");
    expect(dataOf(events(), "gardener_raw_file_skipped").path).toBe("state/raw/gardener/2026/10/02/notes.txt");
  });
});

describe("the rows of one day, settled", () => {
  test("a re-run replaces its first try: of one unit's attempts only the highest counts, though the first filed the later mark", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-02", { attempt: 1, handled_through: "2026-07-01" });
    await fileRecord(root, "2026-10-02", { attempt: 2, handled_through: "2026-06-25" });

    expect((await markOf(root)).mark).toBe("2026-06-25");
  });

  test("two units that filed one key are not attempts at one unit: the first filed wins, by the instant each file says it was written", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-02", { shard: 0, handled_through: "2026-07-01" }, { writtenAtMs: 1_790_000_000_000 });
    await fileRecord(root, "2026-10-02", { shard: 1, handled_through: "2026-07-09" }, { writtenAtMs: 1_790_000_001_000 });
    expect((await markOf(root)).mark).toBe("2026-07-01");

    const flipped = await makeFolder();
    await fileRecord(flipped, "2026-10-02", { shard: 0, handled_through: "2026-07-01" }, { writtenAtMs: 1_790_000_002_000 });
    await fileRecord(flipped, "2026-10-02", { shard: 1, handled_through: "2026-07-09" }, { writtenAtMs: 1_790_000_001_000 });
    expect((await markOf(flipped)).mark).toBe("2026-07-09");
  });

  test("rows of different keys all count, and the latest day of them wins", async () => {
    const root = await makeFolder();
    await fileRecord(root, "2026-10-02", { handled_through: "2026-07-01" }, { run: 1 });
    await fileRecord(root, "2026-10-02", { handled_through: "2026-07-09" }, { run: 2 });

    expect((await markOf(root)).mark).toBe("2026-07-09");
  });
});
