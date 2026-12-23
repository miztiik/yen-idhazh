/** Does the shard route run a planned shard of a real checkout, land what it did on a real origin, and say how every ending came about, over real git? */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { lazyFetches } from "./build-git-sandbox";
import { createPass } from "../src/declare-task-pass";
import type { ServedTask } from "../src/declare-task-function";
import { HOSTILE_MESSAGE, OLD_DAYS_TASK } from "./build-fixture-tasks";
import { buildDeclaration } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { IDENTITY, LANDING_TIMEOUT_MS, MOVE_MAIN_ONCE_THEN_REFUSE, MOVE_MAIN_THEN_REFUSE } from "./build-landing-fixture";
import { WAKE_MS } from "./build-shard-garden";
import { dayFile, ranOf, refusedOf, ShardWorld, WAKE_DAY } from "./build-shard-world";
import type { Garden } from "./build-shard-world";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

// Today is 2026-09-27 and a window of three days keeps the 25th on, so the 19th is old and the 26th is not.
const days = { unit: "days", value: 3 } as const;
const retention = (changes: Declaration): Declaration => buildDeclaration("retention", "active", { window: days, lookback: 26, max_deletes_per_run: null, ...changes });
const OLD_DAYS = retention({ dry_run: false, owns: ["state/old-days"] });
const AGED = dayFile("state/old-days", "2026-09-19");
const FRESH = dayFile("state/old-days", "2026-09-26");
const STATE = { [AGED]: "aged\n", [FRESH]: "fresh\n" };
const RECORD_PATH = /^state\/raw\/gardener\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/;
const MESSAGE = `gardener: old-days on ${WAKE_DAY}`;

// One world at a time: each holds the process's git to its own sandbox, and a describe block's hooks run in turn.
function worldOf(garden: Garden): { get: () => ShardWorld } {
  let world: ShardWorld | undefined;
  beforeAll(async () => { world = await ShardWorld.create(garden); });
  afterAll(() => { world?.close(); });
  return { get: () => { if (world === undefined) throw new Error("the world is not built yet"); return world; } };
}

const hostile = (text: string): boolean => text.includes("example.invalid");

describe("a shard of one live task", () => {
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 6 });

  test("lands its deletion and its record as one commit of the committed identity, and says how the task ended and where the record is", async () => {
    const world = held.get();
    const shard = world.shard();

    const asked = await world.ask(shard);
    const reply = ranOf(asked);

    expect(reply).toMatchObject({
      shard: 0, tasks: ["old-days"], landing: "landed", stopped_because: null, push_try: 1, push_tries: 6, stale_paths: [], stale_count: 0,
      check: null, error: null, where: null, over_budget: false, max_downloaded_mb: 128,
    });
    expect(reply.commit).toBe(world.world.tip(shard));
    expect(reply.record).toMatch(RECORD_PATH);
    expect(reply.finished).toEqual([{
      task: "old-days", outcome: "done", dry_run: false, collection: null, taken_count: 1, written_count: 0, bytes_freed: Buffer.byteLength("aged\n"),
      stopped_because: "exhausted", resume_from: null, fault: null, error: null, where: null, recovered: [], periods: null,
    }]);
    expect([world.world.onOrigin(shard, AGED), world.world.onOrigin(shard, FRESH), world.world.onOrigin(shard, reply.record ?? "")]).toEqual([null, "fresh\n", expect.any(String)]);
    const who = `${IDENTITY.name} <${IDENTITY.email}>`;
    expect(world.world.git(shard.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").trim()).toBe(`${who}|${who}|${MESSAGE}`);
    expect(world.world.git(shard.origin, "show", "--name-only", "--format=", "main").trim().split("\n").sort()).toEqual([AGED, reply.record ?? ""].sort());
    expect(asked.events.map(event => event.type)).toEqual(["gardener_task_planned", "gardener_window_chosen", "gardener_task_finished"]);
    expect(asked.held).toBe(1);
  }, LANDING_TIMEOUT_MS);

  test("reads the plan from the declarations, so the shard number is all that names the task, and a shard past the plan is INPUT", async () => {
    const world = held.get();
    const shard = world.shard();

    const asked = await world.ask(shard, { shard: 1 });

    expect(refusedOf(asked)).toEqual({ version: "2026-12-21", status: "refused", code: "INPUT" });
    expect([asked.lines, asked.held]).toEqual([[], 0]);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);

  test("a shard whose checkout is not at the commit it names is refused before any task runs, naming not-on-revision", async () => {
    const world = held.get();
    const shard = world.shard();

    const asked = await world.ask(shard, { startup: { revision: "c".repeat(40) } });

    expect(ranOf(asked)).toMatchObject({
      landing: null, stopped_because: "check-refused", check: { id: "not-on-revision", task: null, path: null }, finished: [], record: null, push_try: null,
    });
    expect(asked.lines).toEqual([]);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);

  test.each([
    ["a body that is not an object", "plan"],
    ["a key the contract does not declare", { shard: 0, dispatch: { event: "schedule", telemetry_proof: false, force: false }, tasks: ["traces"] }],
    ["a negative shard", { shard: -1, dispatch: { event: "schedule", telemetry_proof: false, force: false } }],
    ["no dispatch", { shard: 0 }],
  ])("%s is INPUT, and the route has held nothing open for it", async (_name, body) => {
    const world = held.get();

    const asked = await world.ask(world.shard(), { body });

    expect(refusedOf(asked)).toMatchObject({ code: "INPUT" });
    expect(asked.held).toBe(0);
  });

  test("a telemetry proof forced beside a force is INPUT, judged before any declaration is read", async () => {
    const world = held.get();

    const asked = await world.ask(world.shard(), { dispatch: { event: "workflow_dispatch", telemetry_proof: true, force: true } });

    expect(refusedOf(asked).code).toBe("INPUT");
  });

  test("a stop the owner asked for before the shard began is CANCELLED, with nothing run and nothing landed", async () => {
    const world = held.get();
    const shard = world.shard();
    const stopped = AbortSignal.abort(new Error("the owner left"));

    const asked = await world.ask(shard, { signal: stopped });

    expect(refusedOf(asked).code).toBe("CANCELLED");
    expect(asked.lines).toEqual([]);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);

  test("a stop the owner asks for while a task runs is CANCELLED, and nothing the tasks did is landed", async () => {
    const world = held.get();
    const shard = world.shard();
    const controller = new AbortController();
    const leaving: ServedTask = {
      kind: "retention", ownedLedgers: [],
      run: async context => {
        controller.abort(new Error("the owner left"));
        return OLD_DAYS_TASK.run(context, () => {});
      },
    };
    const before = world.world.tip(shard);

    const asked = await world.ask(shard, { signal: controller.signal, tables: () => ({ named: { "old-days": leaving }, shared: {} }) });

    expect(refusedOf(asked).code).toBe("CANCELLED");
    expect(world.world.tip(shard)).toBe(before);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);
});

describe("a shard that runs the shipped retention task", () => {
  const OLD_TRACE = "state/traces/2026/09/10/2026-09-10-1-1-work-00.jsonl";
  const held = worldOf({
    tasks: { traces: retention({ dry_run: false, owns: ["state/traces"], window: { unit: "days", value: 7 } }) },
    state: { [OLD_TRACE]: '{"old":"trace"}\n', "state/traces/2026/09/26/2026-09-26-1-1-work-00.jsonl": '{"new":"trace"}\n' },
    attempts: 6,
  });

  test("lands the trace it took, through the shipped task table and not the fixture tasks", async () => {
    const world = held.get();
    const shard = world.shard();

    const reply = ranOf(await world.ask(shard, { tables: null }));

    expect(reply).toMatchObject({ tasks: ["traces"], landing: "landed", finished: [{ task: "traces", outcome: "done", taken_count: 1 }] });
    expect(world.world.onOrigin(shard, OLD_TRACE)).toBeNull();
  }, LANDING_TIMEOUT_MS);
});

describe("the declarations the shard cannot serve", () => {
  const held = worldOf({
    tasks: { "compact-unserved": buildDeclaration("compaction", "active", { owns: ["state/compact/gardener"], dry_run: false, monthly_window: { unit: "forever" } }) },
    state: { "state/compact/gardener/.keep": "" },
  });

  test("are refused as task-not-served, naming the task, before anything runs and with nothing landed", async () => {
    const world = held.get();
    const shard = world.shard();
    const before = world.world.tip(shard);

    const asked = await world.ask(shard, { tables: null });

    expect(ranOf(asked)).toMatchObject({
      landing: null, stopped_because: "check-refused", check: { id: "task-not-served", task: "compact-unserved", path: null }, finished: [], record: null,
    });
    expect([asked.lines, world.world.tip(shard)]).toEqual([[], before]);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard of one dry run", () => {
  const REHEARSED = dayFile("state/rehearsal", "2026-09-19");
  const held = worldOf({ tasks: { rehearsal: retention({ dry_run: true, owns: ["state/rehearsal"] }) }, state: { [REHEARSED]: "aged\n" }, attempts: 6 });

  test("lands its record alone, and deletes nothing", async () => {
    const world = held.get();
    const shard = world.shard();

    const reply = ranOf(await world.ask(shard));

    expect(reply).toMatchObject({ landing: "landed", finished: [{ task: "rehearsal", outcome: "dry-run", dry_run: true, taken_count: 1 }] });
    expect(world.world.git(shard.origin, "show", "--name-only", "--format=", "main").trim()).toBe(reply.record ?? "");
    expect(world.world.onOrigin(shard, REHEARSED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);
});

describe("a task that fails beside one that does not", () => {
  const held = worldOf({
    tasks: { defect: retention({ dry_run: false, owns: ["state/defect"] }), "old-days": OLD_DAYS }, state: { ...STATE, "state/defect/.keep": "" }, attempts: 6,
  });

  test("is said as failed, with its error by type and place and never its text, while its sibling's work lands", async () => {
    const world = held.get();
    const shard = world.shard();

    const asked = await world.ask(shard);
    const reply = ranOf(asked);

    expect(reply).toMatchObject({ tasks: ["defect", "old-days"], landing: "landed" });
    expect(reply.finished.map(each => [each.task, each.outcome])).toEqual([["defect", "failed"], ["old-days", "done"]]);
    expect(reply.finished[0]).toMatchObject({ stopped_because: "failed", fault: "raised", error: "RangeError", taken_count: 0 });
    expect(reply.finished[0]?.where).toMatch(/^src\/[a-z-]+\.ts:\d+$/);
    expect(world.world.onOrigin(shard, AGED)).toBeNull();
    expect(HOSTILE_MESSAGE).toContain("example.invalid");
    expect(hostile(JSON.stringify([asked.answer, asked.lines]))).toBe(false);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard whose commit does not come to rest", () => {
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 2 });

  test("is stale when main changed a path the shard deleted, lands nothing, and names the path; nothing was downloaded to say so", async () => {
    const world = held.get();
    const shard = world.partialShard("config");
    const moved = world.world.advance(shard, { write: { [AGED]: "main rewrote it\n" } }, "another writer changed the aged file");
    const trace = `${shard.checkout}.trace`;
    process.env.GIT_TRACE = trace;

    let reply;
    try {
      reply = ranOf(await world.ask(shard));
    } finally {
      delete process.env.GIT_TRACE;
    }

    expect(reply).toMatchObject({ landing: "stale", push_try: 1, commit: null, stale_paths: [AGED], stale_count: 1, stopped_because: null, check: null });
    expect(reply.record).toMatch(RECORD_PATH);
    expect(world.world.tip(shard)).toBe(moved);
    expect(world.world.onOrigin(shard, reply.record ?? "")).toBeNull();
    expect(world.world.onOrigin(shard, AGED)).toBe("main rewrote it\n");
    expect(lazyFetches(trace)).toBe(0);
  }, LANDING_TIMEOUT_MS);

  test("is refused when main refuses every push, and lands nothing", async () => {
    const world = held.get();
    const shard = world.shard();
    world.world.hook(shard, "pre-receive", "exit 1");
    const before = world.world.tip(shard);

    const reply = ranOf(await world.ask(shard));

    expect(reply).toMatchObject({ landing: "refused", push_try: 2, push_tries: 2, commit: null, stale_paths: [], stopped_because: null });
    expect(world.world.tip(shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);

  test("is lost when other writers land first at every try, and the tip is theirs", async () => {
    const world = held.get();
    const shard = world.shard();
    world.world.race(shard, 2);
    world.world.hook(shard, "pre-receive", MOVE_MAIN_THEN_REFUSE);

    const reply = ranOf(await world.ask(shard));

    expect(reply).toMatchObject({ landing: "lost", push_try: 2, commit: null, stale_paths: [] });
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
  }, LANDING_TIMEOUT_MS);

  test("lands on the second try when the first loses the race, and keeps the other writer's change beside its own", async () => {
    const world = held.get();
    const shard = world.shard();
    world.world.race(shard, 1);
    world.world.hook(shard, "pre-receive", MOVE_MAIN_ONCE_THEN_REFUSE);

    const reply = ranOf(await world.ask(shard));

    expect(reply).toMatchObject({ landing: "landed", push_try: 2, commit: world.world.tip(shard) });
    expect([world.world.onOrigin(shard, "docs/race-1.md"), world.world.onOrigin(shard, AGED)]).toEqual(["writer 1\n", null]);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard stale on more paths than a reply names", () => {
  // Twenty-five old days, from 2026-08-29 on: each is a file the shard deletes and another writer then changes.
  const MANY = Array.from({ length: 25 }, (_, index) => dayFile("state/old-days", new Date(Date.UTC(2026, 7, 29 + index)).toISOString().slice(0, 10)));
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: Object.fromEntries(MANY.map((path, index) => [path, `old ${index}\n`])), attempts: 2 });

  test("names the first twenty and counts all of them", async () => {
    const world = held.get();
    const shard = world.shard();
    world.world.advance(shard, { write: Object.fromEntries(MANY.map(path => [path, "main changed it\n"])) }, "main changed 25 paths");

    const reply = ranOf(await world.ask(shard));

    expect(reply).toMatchObject({ landing: "stale", stale_count: 25 });
    expect(reply.stale_paths).toEqual([...MANY].sort().slice(0, 20));
  }, LANDING_TIMEOUT_MS);
});

describe("a shard's time budget", () => {
  // One minute, where the committed config says twelve, so a task told sixty seconds was told the config's number.
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 6, config: { max_shard_minutes: 1 } });

  test("is the config's, and each task is told how much of it is left, counted from when the tasks started", async () => {
    const world = held.get();
    const shard = world.shard();
    // A clock that moves only when the task moves it, and starts well after zero: a budget counts from the shard's own start.
    let elapsed = 5_000;
    const readings: (number | null)[] = [];
    const watching: ServedTask = {
      kind: "retention", ownedLedgers: [],
      run: async context => {
        readings.push(context.time_left_ms());
        elapsed += 30_000;
        readings.push(context.time_left_ms());
        return createPass({
          collection: "watched", since: null, until: null, ceiling: null, dry_run: context.policy.dry_run, seen: 0, selected: 0, taken: [], bytes_freed: 0,
          stopped_because: "exhausted", resume_from: null,
        });
      },
    };

    const reply = ranOf(await world.ask(shard, { clock: { now: () => WAKE_MS, elapsed: () => elapsed }, tables: () => ({ named: { "old-days": watching }, shared: {} }) }));

    expect(readings).toEqual([60_000, 30_000]);
    expect(reply).toMatchObject({ landing: "landed", finished: [{ task: "old-days" }] });
  }, LANDING_TIMEOUT_MS);
});
