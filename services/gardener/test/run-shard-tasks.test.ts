/** Does a shard run every task, hold each to what it owns, and file exactly one record, and hand back what is left to land without landing any of it? */
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { createRootContext } from "@idhazh/common-contracts";
import type { GardenerCloudEvent, TaskOutcome } from "@idhazh/common-contracts";
import type { ShardClock } from "../src/declare-shard-run";
import type { ServedTask } from "../src/declare-task-function";
import { createPass, PruneInterruptedError } from "../src/declare-task-pass";
import type { PassFields } from "../src/declare-task-pass";
import { GithubUnreachableError, TaskInputError } from "../src/declare-task-errors";
import { FileListing } from "../src/list-task-files";
import { runShardTasks } from "../src/run-shard-tasks";
import { COMPACTION_TASK, FIXTURE_TASKS, HOSTILE_MESSAGE, OLD_DAYS_TASK, WANDERER_NEIGHBOUR } from "./build-fixture-tasks";
import { buildDeclaration } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import {
  IDENTITY, WAKE_ENDED_AT, WAKE_MS, dayFile, declare, pauseGardenerFamily, pinClock, plantGarden, readShardRecord, rowsByTask, runGarden,
} from "./build-shard-garden";
import type { ShardOutcome } from "./build-shard-garden";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

// Today is 2026-09-27 and a window of three days keeps the 25th on, so the 19th is old and the 26th is not.
const AGED = dayFile("state/old-days", "2026-09-19");
const FRESH = dayFile("state/old-days", "2026-09-26");
const REHEARSED = dayFile("state/rehearsal", "2026-09-19");
const RUNNER_FILES = {
  [AGED]: "aged\n", [FRESH]: "fresh\n", [REHEARSED]: "aged\n", "state/compact/gardener/monthly/2025/08.parquet": "compacted\n",
};

const days = { unit: "days", value: 3 } as const;
const retention = (changes: Declaration): Declaration => buildDeclaration("retention", "active", { window: days, lookback: 26, max_deletes_per_run: null, ...changes });
const OLD_DAYS = retention({ dry_run: false, owns: ["state/old-days"] });
const REHEARSAL = retention({ dry_run: true, owns: ["state/rehearsal"] });
const COMPACT_GARDENER = buildDeclaration("compaction", "active", { owns: ["state/compact/gardener"], dry_run: false, monthly_window: { unit: "forever" } });
const RUNNER = declare({ "compact-gardener": COMPACT_GARDENER, "old-days": OLD_DAYS, rehearsal: REHEARSAL });

const finishedOf = (outcome: ShardOutcome, task: string) => outcome.run.finished.find(each => each.task === task);
const onDisk = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));
const plannedOf = (events: readonly GardenerCloudEvent[]) => events.filter(event => event.type === "gardener_task_planned").map(event => event.data);

// A task that hands back the pass it is given, so each way a task can end is one shard over one canned pass.
const scripted = (changes: Partial<PassFields>): ServedTask => ({
  kind: "retention", ownedLedgers: [],
  run: async context => createPass({
    collection: "scripted", since: null, until: null, ceiling: null, dry_run: context.policy.dry_run, seen: 0, selected: 0, taken: [], bytes_freed: 0,
    stopped_because: "exhausted", resume_from: null, ...changes,
  }),
});

describe("a shard runs its tasks and files its record", () => {
  test("runs each task in order, files one record of the wake's day, and hands back the sets to land without landing them", async () => {
    const root = await plantGarden(RUNNER_FILES);

    const { run } = await runGarden(root, RUNNER, ["compact-gardener", "old-days", "rehearsal"]);

    if (run.check !== null) throw new Error(`the shard was refused: ${run.check.id}`);
    expect(run.record).toMatch(/^state\/raw\/gardener\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/);
    expect(onDisk(root, run.record)).toBe(true);
    expect(run.deleted).toEqual([AGED]);
    expect(run.written).toEqual(["state/compact/gardener/2026-09-27.summary"]);
    expect(run.appended).toEqual([]);
    expect(run.finished.map(each => [each.task, each.outcome])).toEqual([["compact-gardener", "done"], ["old-days", "done"], ["rehearsal", "dry-run"]]);
    expect([onDisk(root, AGED), onDisk(root, FRESH), onDisk(root, REHEARSED)]).toEqual([false, true, true]);
    expect(onDisk(root, "state/compact/gardener/2026-09-27.summary")).toBe(true);
  });

  test("says in one row a task what it did, as the live pass and the dry run each did it", async () => {
    const root = await plantGarden(RUNNER_FILES);
    const { run } = await runGarden(root, RUNNER, ["compact-gardener", "old-days", "rehearsal"]);
    if (run.check !== null) throw new Error("refused");

    const rows = await rowsByTask(root, run.record);

    expect(Object.keys(rows)).toEqual(["compact-gardener", "old-days", "rehearsal"]);
    // The listing names the periods of the wake's window, which end on the 24th, so the one day file in them is all it saw.
    expect([rows["old-days"]?.deleted, rows["old-days"]?.dry_run, rows["old-days"]?.candidates_seen, rows["old-days"]?.selected]).toEqual([1, false, 1, 1]);
    expect([rows.rehearsal?.deleted, rows.rehearsal?.dry_run]).toEqual([1, true]);
    expect(Object.values(rows).every(row => row.job === "run-tasks" && row.date === "2026-09-27")).toBe(true);
    expect(new Set(Object.values(rows).map(row => `${row.run_id}/${row.attempt}/${row.shard}`))).toEqual(new Set(["2026-09-27-18012345678/1/0"]));
    // Every row says the instant the shard's work ended, read once; and each task lasted what the pinned clock says.
    expect(new Set(Object.values(rows).map(row => row.work_ended_at))).toEqual(new Set([WAKE_ENDED_AT]));
    expect(Object.values(rows).map(row => row.duration_ms)).toEqual([7, 7, 7]);
    // Nobody weighed the folders the tasks own, and a disk listing downloads nothing.
    expect(Object.values(rows).map(row => [row.cone_bytes, row.downloaded_bytes])).toEqual([[null, null], [null, null], [null, null]]);
  });

  test("a shard of nothing but dry runs still files one record, and lands no write and no deletion", async () => {
    const root = await plantGarden(RUNNER_FILES);

    const { run } = await runGarden(root, declare({ rehearsal: REHEARSAL }), ["rehearsal"]);

    if (run.check !== null) throw new Error("refused");
    expect(onDisk(root, run.record)).toBe(true);
    expect([run.written, run.deleted, run.appended]).toEqual([[], [], []]);
    expect(onDisk(root, REHEARSED)).toBe(true);
  });

  test("files a second record beside the first and never over it, so every wake of a shard is one more file", async () => {
    const root = await plantGarden(RUNNER_FILES);

    const first = await runGarden(root, RUNNER, ["old-days"]);
    const second = await runGarden(root, RUNNER, ["old-days"]);

    if (first.run.check !== null || second.run.check !== null) throw new Error("refused");
    expect(second.run.record).not.toBe(first.run.record);
    expect([onDisk(root, first.run.record), onDisk(root, second.run.record)]).toEqual([true, true]);
    expect((await readShardRecord(root, second.run.record)).map(each => each.row.deleted)).toEqual([0]);
  });
});

describe("a shard's download budget", () => {
  const BIG = 1_258_291;
  const EXACTLY = 1024 * 1024;
  const FILE = dayFile("state/big", "2026-09-19");
  const BIG_DECLARATION = retention({ dry_run: true, owns: ["state/big"] });
  // A task that reads the folder it owns, which a partial clone downloads on demand: here the widening writes the file.
  const reading: ServedTask = {
    kind: "retention", ownedLedgers: [],
    run: async context => {
      const [folder = ""] = context.owned_folders;
      await context.listing.fetch([folder]);
      return createPass({
        collection: folder, since: null, until: null, ceiling: null, dry_run: true, seen: 0, selected: 0, taken: [], bytes_freed: 0,
        stopped_because: "exhausted", resume_from: null,
      });
    },
  };
  // A commit listing of one file of this size, whose widening writes the file to disk, as a partial clone's download does.
  const downloading = (root: string, size: number) => FileListing.fromCommit({
    repoRoot: root, folders: ["state/big"], entries: [{ path: FILE, blob: "b".repeat(40), size }], githubSizes: new Map(), paths: ["state/big"],
    widen: async () => {
      await mkdir(dirname(join(root, ...FILE.split("/"))), { recursive: true });
      await writeFile(join(root, ...FILE.split("/")), Buffer.alloc(size));
    },
  });
  const oneMegabyte = (declarations: ReturnType<typeof declare>) => ({ ...declarations, config: { ...declarations.config, max_downloaded_mb: 1 } });

  test("is not measured by a listing read off the disk, which downloads nothing, so the shard is not over it", async () => {
    const root = await plantGarden(RUNNER_FILES);

    const { run } = await runGarden(root, RUNNER, ["old-days"]);

    expect([run.downloaded_bytes, run.over_budget]).toEqual([null, false]);
  });

  test("is passed when the tasks download strictly more: the shard still ran its tasks and filed its record, and says what it downloaded", async () => {
    const root = await plantGarden();

    const { run, events } = await runGarden(root, oneMegabyte(declare({ "old-days": BIG_DECLARATION })), ["old-days"], {
      listing: downloading(root, BIG), committed: new Set(["state/big"]), tables: { named: { "old-days": reading }, shared: {} },
    });

    if (run.check !== null) throw new Error("refused");
    expect([run.downloaded_bytes, run.over_budget]).toEqual([BIG, true]);
    expect(events.filter(event => event.type === "gardener_shard_over_download_budget").map(event => event.data)).toEqual([
      { severity: "error", shard: 0, downloaded_bytes: BIG, max_downloaded_mb: 1, heaviest_folders: [{ folder: "state/big", bytes: BIG }] },
    ]);
    expect(onDisk(root, run.record)).toBe(true);
    expect((await rowsByTask(root, run.record))["old-days"]?.downloaded_bytes).toBe(BIG);
  });

  test("is not passed at exactly the budget, because over means strictly more", async () => {
    const root = await plantGarden();

    const { run } = await runGarden(root, oneMegabyte(declare({ "old-days": BIG_DECLARATION })), ["old-days"], {
      listing: downloading(root, EXACTLY), committed: new Set(["state/big"]), tables: { named: { "old-days": reading }, shared: {} },
    });

    expect([run.downloaded_bytes, run.over_budget]).toEqual([EXACTLY, false]);
  });
});

describe("a shard's time budget", () => {
  const MINUTE = 60_000;
  const FILES = { "state/first/.keep": "", "state/second/.keep": "" };
  const WATCHED = declare({
    first: retention({ dry_run: true, owns: ["state/first"] }), second: retention({ dry_run: true, owns: ["state/second"] }),
  });
  // A clock that moves only when a test moves it, and starts well after zero: a budget counts from the shard's own start.
  function steppedClock(): { clock: ShardClock; advance: (milliseconds: number) => void } {
    let elapsed = 5_000;
    return { clock: { now: () => WAKE_MS, elapsed: () => elapsed }, advance: milliseconds => { elapsed += milliseconds; } };
  }
  // A task that reads the time left, then lets each of these spans pass and reads it again after each.
  const watching = (readings: (number | null)[], spans: readonly number[], advance: (milliseconds: number) => void): ServedTask => ({
    kind: "retention", ownedLedgers: [],
    run: async context => {
      readings.push(context.time_left_ms());
      for (const span of spans) {
        advance(span);
        readings.push(context.time_left_ms());
      }
      return createPass({
        collection: "watched", since: null, until: null, ceiling: null, dry_run: true, seen: 0, selected: 0, taken: [], bytes_freed: 0,
        stopped_because: "exhausted", resume_from: null,
      });
    },
  });
  async function watch(spans: { first: readonly number[]; second: readonly number[] }, changes: { minutes?: number; timeBudget?: "config" | "none" } = {}) {
    const root = await plantGarden(FILES);
    const { clock, advance } = steppedClock();
    const readings = { first: [] as (number | null)[], second: [] as (number | null)[] };
    const declarations = changes.minutes === undefined ? WATCHED : { ...WATCHED, config: { ...WATCHED.config, max_shard_minutes: changes.minutes } };
    await runGarden(root, declarations, ["first", "second"], {
      clock, ...(changes.timeBudget === undefined ? {} : { timeBudget: changes.timeBudget }),
      tables: { named: { first: watching(readings.first, spans.first, advance), second: watching(readings.second, spans.second, advance) }, shared: {} },
    });
    return readings;
  }

  test("tells each task the milliseconds left of the shard's 12 minutes since the shard started, down to zero and no lower", async () => {
    const readings = await watch({ first: [5 * MINUTE], second: [6 * MINUTE, MINUTE, 10] });

    // The second task starts with what the first left, so the budget is the shard's and not each task's.
    expect(readings).toEqual({ first: [12 * MINUTE, 7 * MINUTE], second: [7 * MINUTE, MINUTE, 0, 0] });
  });

  test("takes the budget from the config, so a smaller knob leaves fewer minutes", async () => {
    const readings = await watch({ first: [30_000], second: [] }, { minutes: 1 });

    expect(readings).toEqual({ first: [MINUTE, MINUTE / 2], second: [MINUTE / 2] });
  });

  test("tells a person's own command nothing, however long it runs, because it has no budget", async () => {
    const readings = await watch({ first: [5 * MINUTE], second: [20 * MINUTE] }, { timeBudget: "none" });

    expect(readings).toEqual({ first: [null, null], second: [null, null] });
  });
});

describe("a shard that has no record to file", () => {
  test("because its own family is paused fails loudly and records nothing, after its tasks ran, and says how each ended", async () => {
    const root = await plantGarden(RUNNER_FILES);
    await pauseGardenerFamily(root);

    const outcome = await runGarden(root, RUNNER, ["old-days"]);

    expect(outcome.run.check).toEqual({ id: "record-not-filed", task: null, path: null });
    expect("record" in outcome.run).toBe(false);
    expect(outcome.run.finished.map(each => each.task)).toEqual(["old-days"]);
    expect(existsSync(join(root, "state", "raw", "gardener"))).toBe(false);
  });

  test("because it runs no task has no row to file, and is refused as a family that takes none is", async () => {
    const root = await plantGarden(RUNNER_FILES);

    const outcome = await runGarden(root, RUNNER, []);

    expect(outcome.run).toEqual({ check: { id: "record-not-filed", task: null, path: null }, finished: [], downloaded_bytes: null, over_budget: false });
    expect(existsSync(join(root, "state", "raw", "gardener"))).toBe(false);
  });
});

describe("a task that reaches outside what it owns", () => {
  const WANDER = declare({
    wanderer: retention({ dry_run: true, owns: ["state/mine"], reads: [WANDERER_NEIGHBOUR] }), "old-days": OLD_DAYS,
  });
  const THEIRS = dayFile(WANDERER_NEIGHBOUR, "2026-09-19");
  const FILES = { [dayFile("state/mine", "2026-09-19")]: "mine\n", [THEIRS]: "theirs\n", [AGED]: "aged\n" };

  test("stops the shard before the next task and before anything is filed, on a dry run too, and says which task and path", async () => {
    const root = await plantGarden(FILES);

    const outcome = await runGarden(root, WANDER, ["wanderer", "old-days"]);

    expect(outcome.run.check).toEqual({ id: "path-not-owned", task: "wanderer", path: THEIRS });
    expect(outcome.run.finished.map(each => [each.task, each.outcome])).toEqual([["wanderer", "dry-run"]]);
    expect(existsSync(join(root, "state", "raw", "gardener"))).toBe(false);
    // The task after it never began, and what the task before it ended as is still said.
    expect(plannedOf(outcome.events)).toHaveLength(1);
    expect(onDisk(root, AGED)).toBe(true);
  });
});

describe("a report a task files through the ledger door", () => {
  const REPORTER = retention({ dry_run: true, owns: ["state/reporter"], window: { unit: "forever" }, lookback: null, appends_to: ["visual-prunes"] });
  const FILES = { "state/reporter/.keep": "", "state/astray/.keep": "", "state/late/.keep": "" };

  test("lands on a dry run, which is what a dry run is for, while every deletion is held back", async () => {
    const root = await plantGarden(FILES);

    const { run } = await runGarden(root, declare({ reporter: REPORTER }), ["reporter"]);

    if (run.check !== null) throw new Error("refused");
    expect(run.appended).toHaveLength(1);
    expect(run.appended[0]).toMatch(/^state\/raw\/visual-prunes\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/);
    expect(onDisk(root, run.appended[0] ?? "")).toBe(true);
    expect([run.written, run.deleted]).toEqual([[], []]);
  });

  test.each([
    ["astray", "a ledger the declaration never names", { ...REPORTER, appends_to: [] }],
    ["late", "a day that is not the wake's", REPORTER],
  ])("%s files a report into %s, and stops the shard before anything is filed", async (name, _why, declaration) => {
    const root = await plantGarden(FILES);

    const outcome = await runGarden(root, declare({ [name]: { ...declaration, owns: [`state/${name}`] } }), [name]);

    expect(outcome.run.check?.id).toBe("append-outside-day");
    expect(outcome.run.check?.task).toBe(name);
    expect(outcome.run.check?.path).toMatch(/^state\/raw\/visual-prunes\/2026\/09\/2[67]\/[0-9a-f-]{36}\.parquet$/);
    expect(existsSync(join(root, "state", "raw", "gardener"))).toBe(false);
  });
});

describe("a task that stops", () => {
  const FILES = { [AGED]: "aged\n", "state/defect/.keep": "", "state/broken/.keep": "" };
  const DECLARATIONS = declare({
    defect: retention({ dry_run: false, owns: ["state/defect"] }), broken: retention({ dry_run: false, owns: ["state/broken"] }), "old-days": OLD_DAYS,
  });

  test("part way hands its pass in the error that stopped it, and that pass is the one recorded, with the cause named and not the wrapper", async () => {
    const root = await plantGarden();
    const taken = dayFile("state/interrupted", "2026-09-19");
    const soFar = createPass({
      collection: "state/interrupted", since: null, until: null, ceiling: null, dry_run: false, seen: 3, selected: 3, taken: [taken], bytes_freed: 5,
      stopped_because: "deferred", resume_from: "x2", fault: "api-unavailable",
    });
    const interrupted: ServedTask = { kind: "retention", ownedLedgers: [], run: () => { throw new PruneInterruptedError(soFar, new GithubUnreachableError()); } };

    const outcome = await runGarden(root, declare({ interrupted: retention({ dry_run: false, owns: ["state/interrupted"] }) }), ["interrupted"], {
      tables: { named: { interrupted }, shared: {} },
    });
    const { run } = outcome;
    if (run.check !== null) throw new Error("refused");

    const row = (await rowsByTask(root, run.record)).interrupted;
    expect([row?.deleted, row?.stopped_because, row?.fault, row?.resume_from]).toEqual([1, "deferred", "api-unavailable", "x2"]);
    expect(run.deleted).toEqual([taken]);
    expect([finishedOf(outcome, "interrupted")?.outcome, finishedOf(outcome, "interrupted")?.error]).toEqual(["deferred", "GithubUnreachableError"]);
  });
  test("because its code is wrong fails its own row, names its error by type alone, and its sibling still runs", async () => {
    const root = await plantGarden(FILES);

    const outcome = await runGarden(root, DECLARATIONS, ["defect", "old-days"]);
    const { run } = outcome;
    if (run.check !== null) throw new Error("refused");

    const rows = await rowsByTask(root, run.record);
    expect([rows.defect?.stopped_because, rows.defect?.fault, rows.defect?.deleted, rows.defect?.resume_from]).toEqual(["failed", "raised", 0, null]);
    expect(rows["old-days"]?.stopped_because).toBe("exhausted");
    expect(run.deleted).toEqual([AGED]);
    const defect = finishedOf(outcome, "defect");
    expect([defect?.outcome, defect?.severity, defect?.error]).toEqual(["failed", "error", "RangeError"]);
    expect(defect?.where).toMatch(/^src\/[a-z-]+\.ts:\d+$/);
    expect(defect?.next).toBe("a code defect stopped it, and the log names the error");
    // What the exception said, which here quotes fetched text, reaches no event, no row and no result.
    expect(HOSTILE_MESSAGE).toContain("example.invalid");
    expect(JSON.stringify([outcome.lines, run.finished])).not.toContain("example.invalid");
    expect(readFileSync(join(root, ...run.record.split("/"))).includes("example.invalid")).toBe(false);
  });

  test("because a service it asks is down is deferred, and the shard still lands what its sibling did", async () => {
    const root = await plantGarden(FILES);

    const outcome = await runGarden(root, DECLARATIONS, ["broken", "old-days"]);
    const { run } = outcome;
    if (run.check !== null) throw new Error("refused");

    const rows = await rowsByTask(root, run.record);
    expect([rows.broken?.stopped_because, rows.broken?.fault, rows.broken?.deleted, rows.broken?.resume_from]).toEqual(["deferred", "api-unavailable", 0, null]);
    expect(run.deleted).toEqual([AGED]);
    expect([finishedOf(outcome, "broken")?.outcome, finishedOf(outcome, "broken")?.severity]).toEqual(["deferred", "warning"]);
    expect([finishedOf(outcome, "old-days")?.outcome, finishedOf(outcome, "old-days")?.severity]).toEqual(["done", "info"]);
  });
});

describe("a collection task", () => {
  const STAND_IN: ServedTask = {
    kind: "collection", ownedLedgers: [],
    run: async context => createPass({
      collection: "workflow-runs", since: null, until: "2026-09-01", ceiling: 2, dry_run: context.policy.dry_run, seen: 5, selected: 3, taken: ["111", "112"],
      bytes_freed: 4096, stopped_because: "ceiling", resume_from: "113", pages_read: 4,
    }),
  };

  test("takes ids and not files: the shard holds none of them to a folder, lands none, and the event says which collection they are of", async () => {
    const root = await plantGarden();
    const declarations = declare({ "workflow-runs": buildDeclaration("collection", "active", { collection: "workflow-runs", dry_run: false }) });

    const { run } = await runGarden(root, declarations, ["workflow-runs"], { tables: { named: {}, shared: { collection: STAND_IN } } });

    if (run.check !== null) throw new Error("refused");
    expect([run.deleted, run.written, run.appended]).toEqual([[], [], []]);
    const row = (await rowsByTask(root, run.record))["workflow-runs"];
    expect([row?.deleted, row?.stopped_because, row?.resume_from, row?.bytes_freed]).toEqual([2, "ceiling", "113", 4096]);
    expect(run.finished[0]).toMatchObject({ task: "workflow-runs", collection: "workflow-runs", taken: ["111", "112"], pages_read: 4, outcome: "ceiling" });
  });
});

describe("each way a task can end", () => {
  const RECOVERED = [{ note: "not-deletable", subject: "777" }] as const;
  const ENDINGS: readonly (readonly [TaskOutcome, "error" | "warning" | "info", boolean, Partial<PassFields>])[] = [
    ["failed", "error", false, { stopped_because: "failed", fault: "raised" }],
    ["deferred", "warning", false, { stopped_because: "deferred", fault: "api-unavailable" }],
    ["dry-run", "info", true, { seen: 2, selected: 1 }],
    ["ceiling", "info", false, { seen: 2, selected: 1, stopped_because: "ceiling", resume_from: "x1", recovered: RECOVERED }],
    ["done", "info", false, { seen: 2, selected: 1, recovered: RECOVERED }],
    ["empty", "info", false, { idle_outcome: "empty" }],
    ["not-due", "info", false, {}],
    ["outside-range", "info", false, { idle_outcome: "outside-range" }],
  ];

  test.each(ENDINGS)("%s is said once, after what the task was planned with, and agrees with its row", async (word, severity, dry, changes) => {
    const root = await plantGarden();
    const declarations = declare({ scripted: retention({ dry_run: dry, owns: ["state/scripted"] }) });

    const outcome = await runGarden(root, declarations, ["scripted"], { tables: { named: { scripted: scripted(changes) }, shared: {} } });
    const { run } = outcome;
    if (run.check !== null) throw new Error("refused");

    expect(outcome.events.map(event => event.type)).toEqual(["gardener_task_planned", "gardener_task_finished"]);
    const [planned, finished] = outcome.events;
    expect(planned?.data).toMatchObject({ task: "scripted", kind: "retention", run_id: IDENTITY.run_id, today: "2026-09-27", operator_range: null });
    expect(finished?.data).toEqual(run.finished[0]);
    expect([run.finished[0]?.outcome, run.finished[0]?.severity]).toEqual([word, severity]);
    const row = (await rowsByTask(root, run.record)).scripted;
    expect([run.finished[0]?.stopped_because, run.finished[0]?.fault, run.finished[0]?.resume_from]).toEqual([row?.stopped_because, row?.fault, row?.resume_from]);
  });
});

describe("what a task is told about the run, and what the run says of each task", () => {
  type Range = readonly [string, string] | null;
  const watching = () => ({ folders: [] as string[][], ranges: [] as Range[], operator: [] as Range[] });
  const spy = (seen: ReturnType<typeof watching>): ServedTask => ({
    kind: "retention", ownedLedgers: [],
    run: async context => {
      seen.folders.push([...context.owned_folders]);
      seen.ranges.push(context.period_range);
      seen.operator.push(context.operator_range);
      return createPass({
        collection: "spy", since: null, until: null, ceiling: null, dry_run: true, seen: 0, selected: 0, taken: [], bytes_freed: 0,
        stopped_because: "exhausted", resume_from: null,
      });
    },
  });
  const declarations = declare({ "old-days": retention({ dry_run: true, owns: ["state/old-days"] }) });
  const FOLDER_FILES = { "state/old-days/2026/09/19/2026-09-19.txt": "aged\n" };

  test.each([
    ["a folder the commit holds that the checkout lacks is walked, and is not absent", new Set(["state/old-days"]), false, [["state/old-days"]], []],
    ["a folder the commit does not hold is not walked, and is absent, though the checkout holds it", new Set<string>(), true, [[]], ["state/old-days"]],
    ["without the commit, a folder the checkout holds is walked", null, true, [["state/old-days"]], []],
    ["without the commit, a folder the checkout lacks is skipped and not failed: absent, and walked as nothing", null, false, [[]], ["state/old-days"]],
  ])("%s", async (_label, committed, held, walked, absent) => {
    const root = await plantGarden(held ? FOLDER_FILES : { "state/elsewhere/.keep": "" });
    const seen = watching();

    const outcome = await runGarden(root, declarations, ["old-days"], { committed, tables: { named: { "old-days": spy(seen) }, shared: {} } });

    expect(outcome.run.check).toBeNull();
    expect(seen.folders).toEqual(walked);
    expect(plannedOf(outcome.events)[0]).toMatchObject({ absent });
  });

  test("a person's range is the task's range and the operator's, and a wake's own window is the task's alone", async () => {
    const asked = watching();
    const scheduled = watching();

    const named = await runGarden(await plantGarden(), declarations, ["old-days"], {
      periodRange: ["2026-09-01", "2026-09-02"], tables: { named: { "old-days": spy(asked) }, shared: {} },
    });
    await runGarden(await plantGarden(), declarations, ["old-days"], { tables: { named: { "old-days": spy(scheduled) }, shared: {} } });

    expect([asked.ranges, asked.operator]).toEqual([[["2026-09-01", "2026-09-02"]], [["2026-09-01", "2026-09-02"]]]);
    expect(plannedOf(named.events)[0]).toMatchObject({ operator_range: ["2026-09-01", "2026-09-02"] });
    // The window a wake builds for three days kept, from today the 27th, is the 24th and the 26 days before it.
    expect([scheduled.ranges, scheduled.operator]).toEqual([[["2026-08-29", "2026-09-24"]], [null]]);
  });

  test("says what each task runs with before it runs and how it ended after, once each, in a context of its own that is a child of the run's", async () => {
    const root = await plantGarden(RUNNER_FILES);
    const context = createRootContext();
    const lines: string[] = [];

    await runShardTasks({
      names: ["old-days", "rehearsal"], repoRoot: root, declarations: RUNNER, identity: IDENTITY, events: { context, write: line => lines.push(line) },
      committed: null, periodRange: null, clock: pinClock(), tables: FIXTURE_TASKS,
    });

    const traced = lines.map(line => JSON.parse(line) as { type: string; traceparent: string; data: { task?: string; declared?: Record<string, unknown> } });
    const planned = traced.filter(event => event.type === "gardener_task_planned");
    const finished = traced.filter(event => event.type === "gardener_task_finished");
    expect(planned.map(event => event.data.task)).toEqual(["old-days", "rehearsal"]);
    expect(finished.map(event => event.data.task)).toEqual(["old-days", "rehearsal"]);
    const spans = (events: typeof planned) => events.map(event => event.traceparent.split("-")[2]);
    expect(spans(planned)).toEqual(spans(finished));
    expect(new Set([...spans(planned), context.spanId]).size).toBe(3);
    expect(new Set(traced.map(event => event.traceparent.split("-")[1]))).toEqual(new Set([context.traceId]));
    // The planned event carries every knob of the declaration and none of what it owns, reads, appends to or says in prose.
    expect(Object.keys(planned[0]?.data.declared ?? {}).sort()).toEqual(["dry_run", "lifecycle_status", "lookback", "max_deletes_per_run", "series", "window"]);
  });
});

describe("a declaration the shard cannot serve stops it before anything runs", () => {
  const FILES = { [AGED]: "aged\n" };
  // The tables of a build that serves one retention task of its own name, and one bound to own the folders of the traces ledger.
  const TABLES = {
    named: { "old-days": OLD_DAYS_TASK, traces: { kind: "retention", ownedLedgers: ["traces"], run: OLD_DAYS_TASK.run } }, shared: { compaction: COMPACTION_TASK },
  } as const;

  test.each([
    ["a declaration nothing serves", "unserved", { ...OLD_DAYS, owns: ["state/unserved"] }],
    ["a task whose kind is not the declaration's", "old-days", COMPACT_GARDENER],
    ["a history task, which only its own job runs", "history", buildDeclaration("history", "active", {})],
    ["a declaration that owns a folder the task's own ledgers do not", "traces", retention({ dry_run: true, owns: ["state/not-traces"] })],
    ["a compaction of trial roots, whose pass for each root is not built yet", "trial-compaction", buildDeclaration("compaction", "active", {
      owns: ["state/raw/pipeline-tests/a/gardener", "state/compact/pipeline-tests/a/gardener"], state_roots: ["state/pipeline-tests/a"],
      monthly_window: { unit: "forever" },
    })],
    ["a compaction whose monthly window drops months, which no code does here", "compact-window", buildDeclaration("compaction", "active", {
      owns: ["state/compact/gardener"], monthly_window: { unit: "months", value: 14 },
    })],
  ])("%s is one refusal naming the task, and no task ran and nothing was filed", async (_label, name, declaration) => {
    const root = await plantGarden(FILES);

    const outcome = await runGarden(root, declare({ [name]: declaration }), [name], { tables: TABLES });

    expect(outcome.run.check).toEqual({ id: "task-not-served", task: name, path: null });
    expect(outcome.run.finished).toEqual([]);
    expect(outcome.lines).toEqual([]);
    expect(onDisk(root, AGED)).toBe(true);
    expect(existsSync(join(root, "state", "raw"))).toBe(false);
  });

  test.each([
    ["a task named twice", ["old-days", "old-days"], {}],
    ["a name no declaration carries", ["nobody"], {}],
    ["a named range for a shard of more than one task", ["old-days", "rehearsal"], { periodRange: ["2026-09-01", "2026-09-02"] as const }],
  ])("%s is a caller's mistake and not a refusal", async (_label, names, overrides) => {
    const root = await plantGarden(FILES);

    await expect(runGarden(root, RUNNER, names, overrides)).rejects.toBeInstanceOf(TaskInputError);
    expect(onDisk(root, AGED)).toBe(true);
  });

  test("an identity that is not one is refused before anything runs", async () => {
    const root = await plantGarden(FILES);

    await expect(runGarden(root, RUNNER, ["old-days"], { identity: { ...IDENTITY, today: "2026-02-30" } })).rejects.toThrow();
    await expect(runGarden(root, RUNNER, ["old-days"], { identity: { ...IDENTITY, revision: "main" } })).rejects.toThrow();
    expect(onDisk(root, AGED)).toBe(true);
  });
});
