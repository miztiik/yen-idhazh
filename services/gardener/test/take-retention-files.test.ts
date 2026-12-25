/** Does a retention task take only the files past its boundary, one at a time, under its ceiling, with nothing opened to weigh them? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PruneInterruptedError } from "../src/declare-task-pass";
import { FileListing } from "../src/list-task-files";
import { firstDayOf, firstKeptDay, firstKeptMonth, ownedTree, takeFiles } from "../src/take-retention-files";
import type { Aged } from "../src/take-retention-files";
import { addUtcDays } from "../src/name-utc-periods";
import { buildRetentionPolicy, buildTaskContext } from "./build-task-context";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

afterAll(removeCheckouts);

const TREE = "state/traces";
const file = (day: string, name = "0001-0.jsonl") => `${TREE}/${day.replaceAll("-", "/")}/${name}`;
// Three days of traces, each file a different size, and a stray beside them.
const FILES = { [file("2026-09-01")]: "a", [file("2026-09-02")]: "bb", [file("2026-09-03")]: "ccc", [file("2026-09-03", "0002-0.jsonl")]: "dddd" };
const DAY_FOLDERS = ["2026-09-01", "2026-09-02", "2026-09-03"].map(day => `${TREE}/${day.replaceAll("-", "/")}`);
const aged = (...days: string[]): Aged[] => days.map(day => ({ path: file(day), day }));
const onDisk = (root: string, path: string) => existsSync(join(root, ...path.split("/")));

async function aTask(changes: Parameters<typeof buildTaskContext>[3] = {}) {
  const root = await makeCheckout(FILES);
  return { root, context: await buildTaskContext(root, [TREE], DAY_FOLDERS, changes), recorder: recordGardenerEvents() };
}

describe("a window becomes the oldest day kept", () => {
  test("a window that keeps for ever takes nothing, a window of days is counted the way the task's reader counts it, and months keep whole calendar months", () => {
    const today = "2026-09-27";
    const fromToday = (days: number) => addUtcDays(today, -(days - 1));

    expect(firstKeptDay({ unit: "forever" }, today, fromToday)).toBeNull();
    expect(firstKeptDay({ unit: "days", value: 7 }, today, fromToday)).toBe("2026-09-21");
    expect(firstKeptDay({ unit: "days", value: 7 }, today, days => addUtcDays(today, -days))).toBe("2026-09-20");
    expect(firstKeptDay({ unit: "months", value: 13 }, today, fromToday)).toBe("2025-09-01");
  });

  test.each<[{ unit: "days"; value: number } | { unit: "months"; value: number } | { unit: "forever" }, string | null]>([
    [{ unit: "forever" }, null], [{ unit: "days", value: 7 }, "2026-09"], [{ unit: "days", value: 30 }, "2026-08"], [{ unit: "months", value: 13 }, "2025-09"],
    [{ unit: "months", value: 1 }, "2026-09"],
  ])("a window of %j keeps whole months back to %p", (window, month) => {
    expect(firstKeptMonth(window, "2026-09-27")).toBe(month);
  });

  test("the first day of a month, or no day for no month", () => {
    expect(firstDayOf("2026-09")).toBe("2026-09-01");
    expect(firstDayOf(null)).toBeNull();
  });

  test("a folder is walked only when the runner handed it to the task", async () => {
    const { context } = await aTask();

    expect(ownedTree(context, TREE)).toBe(TREE);
    expect(ownedTree(context, `${TREE}/`)).toBe(TREE);
    expect(ownedTree(context, "state/seen")).toBeNull();
  });
});

describe("a pass over its files", () => {
  test("deletes each aged file in the order given, weighs it from the listing, and keeps the rest", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: 10 }) });

    const pass = await takeFiles(context, aged("2026-09-01", "2026-09-02"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit });

    expect(pass.taken).toEqual([file("2026-09-01"), file("2026-09-02")]);
    expect([pass.bytes_freed, pass.stopped_because, pass.until, pass.since]).toEqual([3, "exhausted", "2026-09-02", null]);
    expect([onDisk(root, file("2026-09-01")), onDisk(root, file("2026-09-02")), onDisk(root, file("2026-09-03"))]).toEqual([false, false, true]);
  });

  test("on a dry run names the same files and removes none", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: true, max_deletes_per_run: 10 }) });

    const pass = await takeFiles(context, aged("2026-09-01", "2026-09-02"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit });

    expect(pass.taken).toEqual([file("2026-09-01"), file("2026-09-02")]);
    expect(pass.dry_run).toBe(true);
    expect(onDisk(root, file("2026-09-01"))).toBe(true);
  });

  test("stops at the declaration's ceiling and names the file the next pass starts at", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: 1 }) });

    const pass = await takeFiles(context, aged("2026-09-01", "2026-09-02"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit });

    expect([pass.taken, pass.stopped_because, pass.resume_from]).toEqual([[file("2026-09-01")], "ceiling", file("2026-09-02")]);
    expect(onDisk(root, file("2026-09-02"))).toBe(true);
  });

  test("takes a file it never downloaded from its name alone: there is nothing on disk to remove, and that is not an error", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: null }) });
    await takeFiles(context, aged("2026-09-01"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit });

    const again = await takeFiles(context, aged("2026-09-01"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit });

    expect(again.taken).toEqual([file("2026-09-01")]);
    expect(onDisk(root, file("2026-09-01"))).toBe(false);
  });

  test("runs the task's own step after each delete, with the path it deleted", async () => {
    const { context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: null }) });
    const after: string[] = [];

    await takeFiles(context, aged("2026-09-01", "2026-09-02"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit, afterDelete: path => { after.push(path); } });

    expect(after).toEqual([file("2026-09-01"), file("2026-09-02")]);
  });

  test("a step that refuses a delete stops the pass with that file in place and the files before it gone", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: null }) });
    const refuse = (item: Aged) => { if (item.day === "2026-09-02") throw new Error("the summary will not read back"); };

    const stopped = await takeFiles(context, aged("2026-09-01", "2026-09-02"), { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit, beforeDelete: refuse })
      .then(() => null, (error: unknown) => error);

    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect([soFar.taken, soFar.resume_from, soFar.stopped_because]).toEqual([[file("2026-09-01")], file("2026-09-02"), "failed"]);
    expect(onDisk(root, file("2026-09-02"))).toBe(true);
  });

  test("keeps every day when the window keeps for ever: it reads nothing and takes nothing", async () => {
    const { context, recorder } = await aTask();
    const read: string[] = [];
    const walked = (function* () { read.push("walked"); yield* aged("2026-09-01"); })();

    const pass = await takeFiles(context, walked, { collection: "traces", firstKept: null, emit: recorder.emit });

    expect(read).toEqual([]);
    expect([pass.taken, pass.stopped_because, pass.until, pass.idle_outcome]).toEqual([[], "exhausted", null, "not-due"]);
  });

  test("says outside-range for an idle pass when a person named a range", async () => {
    const { context, recorder } = await aTask({ operator_range: ["2026-08-01", "2026-08-31"] });

    expect((await takeFiles(context, [], { collection: "traces", firstKept: null, emit: recorder.emit })).idle_outcome).toBe("outside-range");
  });

  test("a task that names a file it never listed is refused by the listing, and nothing is deleted", async () => {
    const { root, context, recorder } = await aTask({ policy: buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: null }) });

    const stopped = await takeFiles(context, [{ path: `${TREE}/2026/09/09/stray.jsonl`, day: "2026-09-09" }], { collection: "traces", firstKept: "2026-09-10", emit: recorder.emit })
      .then(() => null, (error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    expect(onDisk(root, file("2026-09-03"))).toBe(true);
  });

  test("a listed path that climbs out of the tree stops the pass, and the file it would have reached is still there", async () => {
    const climbing = `${TREE}/../../outside.txt`;
    const root = await makeCheckout({ ...FILES, "outside.txt": "keep" });
    // The listing holds the path, so the id check is all that stands between the pass and the delete: joined
    // onto the checkout, this path is the file beside the state folder.
    const listing = FileListing.fromCommit({
      repoRoot: root, folders: [TREE], entries: [{ path: climbing, blob: "1".repeat(40), size: 4 }], githubSizes: new Map(), paths: [TREE], widen: async () => {},
    });
    const policy = buildRetentionPolicy({ owns: [TREE], dry_run: false, max_deletes_per_run: null });
    const context = await buildTaskContext(root, [TREE], DAY_FOLDERS, { listing, policy });
    const recorder = recordGardenerEvents();

    const stopped = await takeFiles(context, [{ path: climbing, day: "2026-09-01" }], { collection: "traces", firstKept: "2026-09-03", emit: recorder.emit })
      .then(() => null, (error: unknown) => error);

    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect([soFar.stopped_because, soFar.fault, soFar.taken, soFar.resume_from]).toEqual(["failed", "raised", [], null]);
    expect(onDisk(root, "outside.txt")).toBe(true);
  });
});

describe("the window a pass holds its files to", () => {
  test("is the days before the first kept day on a scheduled pass", async () => {
    const { context, recorder } = await aTask();

    const pass = await takeFiles(context, [], { collection: "traces", firstKept: "2026-09-21", emit: recorder.emit });

    expect([pass.since, pass.until]).toEqual([null, "2026-09-20"]);
  });

  test.each<[[string, string], string, string]>([
    [["2026-08", "2026-09"], "2026-08-01", "2026-09-30"], [["2026-08-05", "2026-08-09"], "2026-08-05", "2026-08-09"],
  ])("is the range a person named, %j, whole: from %s to %s", async (range, since, until) => {
    const { context, recorder } = await aTask({ period_range: range });

    const pass = await takeFiles(context, [], { collection: "traces", firstKept: "2026-09-21", emit: recorder.emit });

    expect([pass.since, pass.until]).toEqual([since, until]);
  });
});
