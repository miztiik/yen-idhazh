/** How far back does the traces task keep the committed span traces, and what does it leave alone? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { dataOf } from "./record-gardener-events";
import { makeCheckout, makeFolder, plantFiles, removeCheckouts } from "./make-checkout";
import { runCommittedTask } from "./build-committed-task-run";

afterAll(removeCheckouts);

// A day inside the committed window's own month, so the fixtures read as a recent run.
const TRACE_TODAY = "2026-08-20";

const trace = (runId: string): string => `state/traces/${runId.slice(0, 4)}/${runId.slice(5, 7)}/${runId.slice(8, 10)}/${runId}-1-work-00.jsonl`;
const record = (runId: string): string => `${JSON.stringify({ name: "item", started_at: `${runId.slice(0, 10)}T02:20:00Z`, duration_ms: 1234 })}\n`;
const plantTraces = (...runIds: string[]) => makeCheckout(Object.fromEntries(runIds.map(runId => [trace(runId), record(runId)])));
const held = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));

describe("the window a scheduled wake reads", () => {
  test("takes the backlog inside its lookback in path order, keeps the last seven days, and leaves what lies beyond the lookback", async () => {
    const root = await plantTraces("2026-08-20-1", "2026-08-14-1", "2026-08-13-1", "2026-08-09-1", "2026-08-07-1");

    // A lookback of five days keeps the listing the wake names small; the committed lookback is the planner's to test.
    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY, wake: true, changes: { lookback: 5 } });

    expect(pass.taken).toEqual([trace("2026-08-09-1"), trace("2026-08-13-1")]);
    expect([pass.since, pass.until]).toEqual(["2026-08-08", "2026-08-13"]);
    expect(["2026-08-20-1", "2026-08-14-1", "2026-08-07-1"].map(runId => held(root, trace(runId)))).toEqual([true, true, true]);
    expect(["2026-08-13-1", "2026-08-09-1"].map(runId => held(root, trace(runId)))).toEqual([false, false]);
  });

  test("bounds the tree by its window: of one run a day, exactly the window's days survive", async () => {
    const runs = Array.from({ length: 8 }, (_unused, back) => `2026-08-${String(20 - back).padStart(2, "0")}-1`);
    const root = await plantTraces(...runs);

    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY });

    expect(runs.map(runId => held(root, trace(runId)))).toEqual([true, true, true, true, true, true, true, false]);
    expect([pass.taken, pass.stopped_because, pass.until]).toEqual([[trace("2026-08-13-1")], "exhausted", "2026-08-13"]);
  });
});

describe("what a pass takes, and what it reports of it", () => {
  test("weighs a trace from the listing and says the window it chose before it deleted anything", async () => {
    const root = await plantTraces("2026-07-30-1");

    const { pass, events } = await runCommittedTask("traces", root, { today: TRACE_TODAY });

    expect(pass.bytes_freed).toBe(Buffer.byteLength(record("2026-07-30-1")));
    expect(dataOf(events, "gardener_window_chosen")).toMatchObject({
      collection: "state/traces", since: null, until: "2026-08-13", ceiling: 500, dry_run: false, mark: null,
    });
  });

  test("a dry run names the trace and leaves it", async () => {
    const root = await plantTraces("2026-07-30-1");

    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY, changes: { dry_run: true } });

    expect([pass.dry_run, pass.taken, held(root, trace("2026-07-30-1"))]).toEqual([true, [trace("2026-07-30-1")], true]);
  });

  test("a trace newer than the date it was handed is never taken", async () => {
    const root = await plantTraces("2026-08-20-1", "2026-01-01-1");

    const { pass } = await runCommittedTask("traces", root, { today: "2026-08-05" });

    expect([held(root, trace("2026-08-20-1")), held(root, trace("2026-01-01-1")), pass.taken]).toEqual([true, false, [trace("2026-01-01-1")]]);
  });

  test("a tree tracing never wrote is walked as nothing", async () => {
    const root = await makeFolder();

    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY });

    expect([pass.taken, pass.seen, pass.bytes_freed]).toEqual([[], 0, 0]);
  });

  test("stops at the declaration's ceiling and names the trace the next pass starts at", async () => {
    const root = await plantTraces("2026-07-28-1", "2026-07-29-1", "2026-07-30-1");

    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY, changes: { max_deletes_per_run: 2 } });

    expect([pass.taken, pass.stopped_because, pass.resume_from]).toEqual([[trace("2026-07-28-1"), trace("2026-07-29-1")], "ceiling", trace("2026-07-30-1")]);
    expect(held(root, trace("2026-07-30-1"))).toBe(true);
  });
});

describe("a file that is not a trace of a past day is left alone", () => {
  test("whatever its name, wherever it sits and however old its neighbours", async () => {
    const root = await plantTraces("2026-06-11-1");
    const strays = [
      "state/traces/notes.txt", "state/traces/2026/06/stray.jsonl", "state/traces/2026/6/11/short-month.jsonl", "state/traces/2026/06/11/more/deeper.jsonl",
      "state/traces/2026/06/11/not-a-trace.txt", "state/traces/2026/02/30/no-such-day.jsonl",
    ];
    await plantFiles(root, Object.fromEntries(strays.map(path => [path, "x"])));

    const { pass } = await runCommittedTask("traces", root, { today: TRACE_TODAY });

    expect(pass.taken).toEqual([trace("2026-06-11-1")]);
    expect(strays.map(path => held(root, path))).toEqual(strays.map(() => true));
  });
});
