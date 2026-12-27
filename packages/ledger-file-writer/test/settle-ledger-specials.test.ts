/** Do the preferences and the four special settlements choose the rows Python's `settle_rows` chooses? */
import { describe, expect, test } from "bun:test";
import { LEDGER_DECLARATIONS, SettleRefused } from "../src";
import type { DoorLedgerDeclaration, DoorLedgerName, StoredFiles } from "../src";
import { HOST_MODEL_FIELDS, LEGACY_CPU_FIELDS } from "../src/settle/refuse-discarded-host-history";
import { DAY, held, marksOf } from "./held-ledger-row";

const door = (ledger: DoorLedgerName): DoorLedgerDeclaration<object> => LEDGER_DECLARATIONS[ledger];
const refusalOf = (run: () => unknown): SettleRefused => {
  try { run(); } catch (caught) {
    expect(caught).toBeInstanceOf(SettleRefused);
    return caught as SettleRefused;
  }
  throw new Error("expected the settlement to refuse");
};

describe("feed-health prefers the row that carried entries, else the one checked definitely later", () => {
  const feed = (mark: string, cells: object) =>
    ({ run_id: "r1", feed_id: "f1", outcome: "ok", items: 3, checked_at: "2026-12-01T10:00:00Z", mark, ...cells });
  const winnerOf = (kept: object, later: object) =>
    marksOf(door("feed-health").settle([[held("feed-health", feed("kept", kept), { unit: 1 })],
      [held("feed-health", feed("later", later), { unit: 2 })]]).rows)[0];

  test("an answered read beats an empty one, whichever is newer", () => {
    expect(winnerOf({}, { items: 0, checked_at: "2026-12-01T11:00:00Z" })).toBe("kept");
    expect(winnerOf({ items: 0 }, { checked_at: "2026-12-01T09:00:00Z" })).toBe("later");
    expect(winnerOf({}, { outcome: "transient", items: 0, checked_at: "2026-12-01T11:00:00Z" })).toBe("kept");
  });

  test("between two rows that agree, the later check wins only when the two recorded intervals do not overlap", () => {
    expect(winnerOf({}, { checked_at: "2026-12-01T10:00:01Z" })).toBe("later");
    expect(winnerOf({}, { checked_at: "2026-12-01T10:00:00.500Z" })).toBe("kept");
    expect(winnerOf({ checked_at: "2026-12-01T10:00:00.250Z" }, { checked_at: "2026-12-01T10:00:00.250Z" })).toBe("kept");
    expect(winnerOf({ outcome: "transient", items: 0 }, { outcome: "blocked", items: 0, checked_at: "2026-12-01T10:05:00Z" }))
      .toBe("later");
    expect(winnerOf({}, { checked_at: "2026-12-01T09:00:00Z" })).toBe("kept");
  });

  test("a row that cannot be ordered keeps the kept row and says so, where Python kept it unannounced", () => {
    const settled = door("feed-health").settle([[held("feed-health", feed("kept", {}), { unit: 1 })],
      [held("feed-health", feed("later", { checked_at: "yesterday" }), { unit: 2 })]]);

    expect(marksOf(settled.rows)).toEqual(["kept"]);
    expect(settled.unreadablePreferences).toEqual([{ key: ["r1", "f1"], reason: "checked_at is not a recorded instant" }]);
  });
});

describe("item-health prefers the row that names the machine which ran the item", () => {
  const item = (mark: string, cells: object) => ({ date: DAY, run_id: `${DAY}-1`, item_id: "i1", machine_job: null, mark, ...cells });
  const census = held("item-health", item("census", { analyze_ms: 40 }), { unit: 1, job: "assemble" });
  const work = held("item-health", item("work", { machine_job: "work", analyze_ms: null }), { unit: 2, job: "work" });

  test("whichever of the two jobs was filed first", () => {
    expect(marksOf(door("item-health").settle([[census], [work]]).rows)).toEqual(["work"]);
    expect(marksOf(door("item-health").settle([[work], [census]]).rows)).toEqual(["work"]);
  });

  test("two rows that both name a machine, or neither, leave the one on record", () => {
    const other = held("item-health", item("other", { machine_job: "work" }), { unit: 3 });
    const anonymous = held("item-health", item("anonymous", {}), { unit: 3 });

    expect(marksOf(door("item-health").settle([[work], [other]]).rows)).toEqual(["work"]);
    expect(marksOf(door("item-health").settle([[census], [anonymous]]).rows)).toEqual(["census"]);
  });

  test("a row is kept whole, and the reading only the dropped census row held is named", () => {
    const settled = door("item-health").settle([[census], [work]]);

    expect(settled.droppedCells.map(({ cell }) => cell)).toEqual(["analyze_ms"]);
  });
});

describe("holdout-pairs prefer the newer mark", () => {
  const mark = (name: string, markedOn: string) => ({ left_url: "https://a.example/", right_url: "https://b.example/", marked_on: markedOn, mark: name });
  const winnerOf = (kept: string, later: string) => marksOf(door("holdout-pairs").settle([
    [held("holdout-pairs", mark("kept", kept), { unit: 1 })], [held("holdout-pairs", mark("later", later), { unit: 2 })],
  ]).rows)[0];

  test("a later day wins, the same day filed later wins, an earlier day does not", () => {
    expect(winnerOf("2026-09-19", "2026-10-08")).toBe("later");
    expect(winnerOf("2026-09-19", "2026-09-19")).toBe("later");
    expect(winnerOf("2026-09-19", "2026-09-18")).toBe("kept");
  });
});

describe("story-grouping prefers the newest accepted observation", () => {
  const observed = (mark: string, revision: number, cells: object = {}) => ({ date: DAY, observation_revision: revision, mark, ...cells });
  const settle = (...rows: object[]) => door("story-grouping").settle(rows.map((row, index) => [held("story-grouping", row, { unit: index + 1 })]));

  test("a higher revision replaces the kept one, a lower one does not, whichever was filed first", () => {
    expect(marksOf(settle(observed("r1", 1), observed("r2", 2)).rows)).toEqual(["r2"]);
    expect(marksOf(settle(observed("r2", 2), observed("r1", 1)).rows)).toEqual(["r2"]);
  });

  test("the same observation filed twice is one, and two different ones at one revision refuse", () => {
    expect(marksOf(settle(observed("a", 1), observed("a", 1)).rows)).toEqual(["a"]);

    const refusal = refusalOf(() => settle(observed("a", 3), observed("b", 3)));
    expect(refusal).toMatchObject({ reason: "conflicting-observations", ledger: "story-grouping" });
    expect(refusal.facts).toEqual([`date ${DAY}`, "revision 3"]);
  });
});

describe("harvest-corpus-runs keep every attempt", () => {
  const receipt = (mark: string, attempt: number, cells: object = {}) => ({ date: DAY, run_id: `${DAY}-1`, attempt, mark, ...cells });

  test("an earlier attempt survives a later one although both are one work unit", () => {
    const settled = door("harvest-corpus-runs").settle([
      [held("harvest-corpus-runs", receipt("one", 1), { unit: 1, attempt: 1 })],
      [held("harvest-corpus-runs", receipt("two", 2), { unit: 1, attempt: 2 })],
    ]);

    expect(marksOf(settled.rows)).toEqual(["one", "two"]);
  });

  test("the same attempt filed twice is one receipt, and a different receipt for it refuses", () => {
    const first = held("harvest-corpus-runs", receipt("one", 1), { unit: 1 });

    expect(marksOf(door("harvest-corpus-runs").settle([[first], [held("harvest-corpus-runs", receipt("one", 1), { unit: 2 })]]).rows))
      .toEqual(["one"]);
    const refusal = refusalOf(() => door("harvest-corpus-runs")
      .settle([[first], [held("harvest-corpus-runs", receipt("changed", 1), { unit: 2 })]]));
    expect(refusal).toMatchObject({ reason: "conflicting-harvest-receipt", ledger: "harvest-corpus-runs" });
    expect(refusal.facts).toEqual([`date/run/attempt ${DAY},${DAY}-1,1`]);
  });
});

describe("run-shards keep the last numeric count by the order the rows were first filed in", () => {
  const FIRST = "00000000-0000-8000-8000-000000000001";
  const SECOND = "00000000-0000-8000-8000-000000000002";
  const count = (mark: string, shards: number | null, writtenAtMs: number, fileId: string) =>
    ({ date: DAY, run_id: `${DAY}-1`, shards, written_at_ms: writtenAtMs, file_id: fileId, mark });
  const winnerOf = (kept: object, later: object, attempts: [number, number] = [1, 1]) => marksOf(door("run-shards").settle([
    [held("run-shards", kept, { unit: 1, attempt: attempts[0] })], [held("run-shards", later, { unit: 2, attempt: attempts[1] })],
  ]).rows)[0];

  test("a number beats an unknown count whichever is later, and a later unknown never erases it", () => {
    expect(winnerOf(count("kept", 4, 100, FIRST), count("later", null, 900, SECOND))).toBe("kept");
    expect(winnerOf(count("kept", null, 900, SECOND), count("later", 4, 100, FIRST))).toBe("later");
  });

  test("between two numbers the later filing wins, then the larger file id, and a tie keeps the row on record", () => {
    expect(winnerOf(count("kept", 4, 100, SECOND), count("later", 5, 200, FIRST))).toBe("later");
    expect(winnerOf(count("kept", 4, 200, SECOND), count("later", 5, 100, FIRST))).toBe("kept");
    expect(winnerOf(count("kept", 4, 100, FIRST), count("later", 5, 100, SECOND))).toBe("later");
    expect(winnerOf(count("kept", 4, 100, SECOND), count("later", 5, 100, FIRST))).toBe("kept");
    expect(winnerOf(count("kept", 4, 100, FIRST), count("later", 5, 100, FIRST))).toBe("kept");
  });

  test("the attempt of the writer decides nothing: the row's own filing provenance does", () => {
    expect(winnerOf(count("kept", 4, 100, FIRST), count("later", 5, 200, SECOND), [3, 1])).toBe("later");
  });

  test("settles to one row however the files are ordered and however a packing schedule folds them", () => {
    const fileId = (n: number) => `00000000-0000-8000-8000-${String(n).padStart(12, "0")}`;
    const filings: [shards: number | null, writtenAtMs: number][] = [[1, 1000], [2, 1001], [3, 1002], [null, 1003], [4, 1004], [null, 1005]];
    const files = filings.map(([shards, at], index) =>
      [held("run-shards", count(`filing-${index}`, shards, at, fileId(index + 1)), { unit: index + 1, attempt: 1 + (index % 3) })]);
    const settle = (list: StoredFiles<object>) => door("run-shards").settle(list).rows;
    const shardsOf = (rows: ReturnType<typeof settle>) => rows.map(({ row }) => (row as { shards: number | null }).shards);

    expect(shardsOf(settle(files))).toEqual([4]);
    expect(shardsOf(settle([...files].reverse()))).toEqual([4]);
    for (let cut = 1; cut < files.length; cut += 1) {
      expect(shardsOf(settle([settle(files.slice(0, cut)), ...files.slice(cut)]))).toEqual([4]);
    }
  });

  test("a tie on the instant falls to the file id through the same ordering and packing", () => {
    const files = ([[1, FIRST], [3, "00000000-0000-8000-8000-000000000003"], [null, "00000000-0000-8000-8000-000000000004"]] as const)
      .map(([shards, fileId], index) => [held("run-shards", count(`filing-${index}`, shards, 1000, fileId), { unit: index + 1 })]);
    const settle = (list: StoredFiles<object>) => door("run-shards").settle(list).rows;
    const shardsOf = (rows: ReturnType<typeof settle>) => rows.map(({ row }) => (row as { shards: number | null }).shards);

    expect(shardsOf(settle(files))).toEqual([3]);
    expect(shardsOf(settle([...files].reverse()))).toEqual([3]);
    expect(shardsOf(settle([settle(files.slice(0, 2)), ...files.slice(2)]))).toEqual([3]);
  });
});

describe("story-clusters keep every accepted revision, sorted", () => {
  const cluster = (mark: string, date: string, revision: number) => ({ date, observation_revision: revision, mark });
  const settle = (...rows: object[]) => door("story-clusters").settle(rows.map((row, index) => [held("story-clusters", row, { unit: index + 1 })]));

  test("by day and then by numeric revision, whatever order the files came in", () => {
    const settled = settle(cluster("d2r1", "2026-12-02", 1), cluster("r10", DAY, 10), cluster("r2", DAY, 2), cluster("r9", DAY, 9));

    expect(marksOf(settled.rows)).toEqual(["r2", "r9", "r10", "d2r1"]);
  });

  test("the same observation twice is one, and two different ones at one revision refuse", () => {
    expect(marksOf(settle(cluster("a", DAY, 1), cluster("a", DAY, 1)).rows)).toEqual(["a"]);
    expect(refusalOf(() => settle(cluster("a", DAY, 1), cluster("b", DAY, 1)))).toMatchObject({
      reason: "conflicting-observations", ledger: "story-clusters",
    });
  });
});

describe("host-fingerprint settles by the task a row measured", () => {
  const RUN = `${DAY}-1`;
  const task = { pipeline_name: "digest", task_name: "work", job: null };
  const hardware = (mark: string, cells: object = {}) =>
    ({ version: "2026-11-26", date: DAY, run_id: RUN, shard: 0, ...task, cpu_logical_processors: 4, mark, ...cells });
  const model = (mark: string, cells: object = {}) =>
    ({ version: "2026-10-26", date: DAY, run_id: RUN, shard: 0, ...task, cpu_logical_processors: 4, model_load_ms: 123.5, mark, ...cells });
  const own = (row: object, unit: number, attempt = 1) => held("host-fingerprint", row, { unit, attempt, pipeline: "digest", task: "work", job: null });
  const settle = (files: ReturnType<typeof own>[][], preserveHistory?: boolean) =>
    door("host-fingerprint").settle(files, preserveHistory === undefined ? undefined : { preserveHistory });

  test("a row naming its task and a legacy row naming only a job are two records", () => {
    const legacy = held("host-fingerprint", { version: "2026-09-20", date: DAY, run_id: RUN, job: "work", shard: 0, mark: "legacy" }, { unit: 2, job: "work" });

    expect(marksOf(settle([[own(hardware("task"), 1)], [legacy]]).rows)).toEqual(["task", "legacy"]);
  });

  test("an identity that names half a task, or no job and no task, refuses", () => {
    const half = { ...hardware("half"), task_name: null };
    const nameless = { ...hardware("nameless"), pipeline_name: null, task_name: null, job: null };

    for (const row of [half, nameless]) {
      expect(refusalOf(() => settle([[own(row, 1)]]))).toMatchObject({ reason: "incomplete-host-identity", ledger: "host-fingerprint" });
    }
  });

  test("a unit ranks per record, so a keyed row from another shard never supersedes this one", () => {
    const shardZero = own(hardware("shard-0"), 1, 1);
    const shardOne = own(hardware("shard-1", { shard: 1 }), 1, 2);

    expect(marksOf(settle([[shardZero], [shardOne]]).rows)).toEqual(["shard-0", "shard-1"]);
  });

  test("a later attempt of the same unit and record replaces the earlier one", () => {
    expect(marksOf(settle([[own(hardware("try-1"), 1, 1)], [own(hardware("try-2"), 1, 2)]]).rows)).toEqual(["try-2"]);
  });

  test("of two units that filed one record the first stands, and the cells only the dropped row held are named", () => {
    const settled = settle([[own(hardware("first"), 1)], [own(hardware("second", { vm_size: "Standard_D4" }), 2)]]);

    expect(marksOf(settled.rows)).toEqual(["first"]);
    expect(settled.droppedCells).toEqual([{ key: [DAY, RUN, "digest", "work", "0"], cell: "vm_size" }]);
  });

  describe("the history guard", () => {
    const superseded = () => [[own(model("old reading"), 1, 1)], [own(hardware("fresh"), 1, 2)]];

    test("refuses a settlement that would discard a historical reading, and lets a reader that does not ask see the current row", () => {
      expect(refusalOf(() => settle(superseded(), true))).toMatchObject({ reason: "host-history-discarded", ledger: "host-fingerprint" });
      expect(marksOf(settle(superseded(), false).rows)).toEqual(["fresh"]);
      expect(marksOf(settle(superseded()).rows)).toEqual(["fresh"]);
    });

    test("lets a row go whose readings the kept row carries, and never refuses the current hardware capture", () => {
      const carried = [[own(model("old reading"), 1, 1)], [own(model("same reading", { version: "2026-11-28" }), 1, 2)]];
      const hardwareFirst = [[own(hardware("fresh"), 1, 1)], [own(model("older stamp"), 1, 2)]];

      expect(marksOf(settle(carried, true).rows)).toEqual(["same reading"]);
      expect(marksOf(settle([[own(hardware("fresh"), 1, 1)], [own(hardware("again"), 1, 2)]], true).rows)).toEqual(["again"]);
      // The row that goes is the hardware capture of the earlier attempt, and a current capture holds nothing historical.
      expect(marksOf(settle(hardwareFirst, true).rows)).toEqual(["older stamp"]);
    });

    test("refuses a reading that the kept row reads differently under another stamp, and allows it under one stamp", () => {
      const reread = [[own(model("old reading"), 1, 1)], [own(model("new reading", { version: "2026-11-28", model_load_ms: 99 }), 1, 2)]];
      const same = [[own(model("old reading"), 1, 1)], [own(model("new reading", { model_load_ms: 99 }), 1, 2)]];

      expect(refusalOf(() => settle(reread, true))).toMatchObject({ reason: "host-history-discarded" });
      expect(marksOf(settle(same, true).rows)).toEqual(["new reading"]);
    });

    test("names the legacy CPU and model cells the same way Python's constants do", () => {
      expect([...HOST_MODEL_FIELDS].sort()).toEqual(["model_load_ms", "server_prompt_seconds", "server_prompt_tokens"]);
      expect([...LEGACY_CPU_FIELDS].sort()).toEqual(["cores", "mhz_at_probe", "mhz_max", "threads"]);
    });

    test("counts any filled cell of the dropped row, so a lost job label alone refuses, as in Python", () => {
      const labelled = model("labelled", { job: "work", model_load_ms: null, server_prompt_tokens: null, server_prompt_seconds: null });

      expect(refusalOf(() => settle([[own(labelled, 1, 1)], [own(hardware("fresh"), 1, 2)]], true)))
        .toMatchObject({ reason: "host-history-discarded" });
    });
  });
});
