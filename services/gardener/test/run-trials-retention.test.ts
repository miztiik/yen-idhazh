/** Does the trials task keep the declared case traces out of the published series, and tidy what it empties? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { PruneInterruptedError } from "../src/declare-task-pass";
import { makeCheckout, makeFolder, removeCheckouts } from "./make-checkout";
import { runCommittedTask } from "./build-committed-task-run";

afterAll(removeCheckouts);

const TRIAL = "state/raw/traces/pipeline-tests/production-settings";
const TODAY = "2026-09-15";

// A trial trace as a pipeline-test run writes it: under its day's folders, named for the ledger it traces.
const traceOf = (ledger: string, day: string, root = TRIAL): string => `${root}/${day.replaceAll("-", "/")}/${ledger}.jsonl`;
const held = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));
const plant = (...paths: string[]) => makeCheckout(Object.fromEntries(paths.map(path => [path, "{}\n"])));
const LIVE = { dry_run: false };

describe("a trial file past the window", () => {
  test("goes, and a recent one stays", async () => {
    const root = await plant(traceOf("seen", "2026-06-12"), traceOf("seen", "2026-09-10"), traceOf("item-health", "2026-06-11"));

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect([...pass.taken].sort()).toEqual([traceOf("item-health", "2026-06-11"), traceOf("seen", "2026-06-12")]);
    expect(held(root, traceOf("seen", "2026-09-10"))).toBe(true);
  });

  test("on a dry run is named and left where it is", async () => {
    const root = await plant(traceOf("seen", "2026-06-12"));

    const { pass } = await runCommittedTask("trials", root, { today: TODAY });

    expect([pass.dry_run, pass.taken, held(root, traceOf("seen", "2026-06-12"))]).toEqual([true, [traceOf("seen", "2026-06-12")], true]);
  });

  test("is read when it is the trace a trial run really writes", async () => {
    const root = await plant(`${TRIAL}/2026/06/12/40000000001-00.jsonl`);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect(pass.taken).toEqual([`${TRIAL}/2026/06/12/40000000001-00.jsonl`]);
  });

  test("is dated by the path below its own root, so a date-like case name cannot date it", async () => {
    const root = `state/raw/traces/pipeline-tests/case-2026-09-10`;
    const checkout = await plant(traceOf("a", "2026-06-12", root), traceOf("b", "2026-09-10", root));

    const { pass } = await runCommittedTask("trials", checkout, { today: TODAY, changes: { ...LIVE, owns: [root] } });

    expect([pass.taken, held(checkout, traceOf("b", "2026-09-10", root))]).toEqual([[traceOf("a", "2026-06-12", root)], true]);
  });
});

describe("a file that is kept", () => {
  test("is one dated after the wake", async () => {
    const root = await plant(traceOf("future", "2026-12-25"));

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect(pass.taken).toEqual([]);
  });

  test.each([
    ["a name with no date", `${TRIAL}/notes.txt`],
    ["a month head whose month is 13, which a calendar sum would date to the next January", `${TRIAL}/2026-13.csv`],
    ["an execution number under the root, which a sum would read as year 1 and month 0", `${TRIAL}/40000000001-00.jsonl`],
  ])("is %s, rather than refused or dated by arithmetic", async (_label, path) => {
    const root = await plant(path);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect([pass.taken, held(root, path)]).toEqual([[], true]);
  });

  test("is one outside the folders the declaration owns, a trial ledger or a declared ledger however old its rows", async () => {
    const outside = [
      "state/raw/pipeline-tests/production-settings/item-health/2026/06/11/fixture.parquet", "state/raw/item-health/2026/01/01/fixture.parquet",
    ];
    const root = await plant(traceOf("seen", "2026-06-12"), ...outside);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect(pass.taken).toEqual([traceOf("seen", "2026-06-12")]);
    expect(outside.map(path => held(root, path))).toEqual([true, true]);
  });

  test("is one the wake did not name: a scheduled wake takes the days it names and no older day", async () => {
    const named = traceOf("seen", "2026-06-12");
    const older = traceOf("seen", "2026-05-01");
    const firstKept = traceOf("seen", "2026-06-18");
    const root = await plant(named, older, firstKept);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, wake: true, changes: LIVE });

    expect([pass.taken, held(root, older), held(root, firstKept)]).toEqual([[named], true, true]);
  });

  test("is not a tree that was never written, which is no error", async () => {
    const { pass } = await runCommittedTask("trials", await makeFolder(), { today: TODAY, changes: LIVE });

    expect([pass.taken, pass.seen]).toEqual([[], 0]);
  });
});

describe("a range of months a person names", () => {
  test("takes the files of those months, a month head by its last day, and nothing of another month", async () => {
    const head = `${TRIAL}/2026-05.csv`;
    const day = traceOf("seen", "2026-05-10");
    const june = traceOf("seen", "2026-06-12");
    const root = await plant(head, day, june);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, periodRange: ["2026-05", "2026-05"], changes: LIVE });

    expect([[...pass.taken].sort(), pass.since, pass.until, held(root, june)]).toEqual([[head, day].sort(), "2026-05-01", "2026-05-31", true]);
  });
});

describe("the folders a pass empties", () => {
  test("an emptied trial root is taken away with its last file, and nothing above it", async () => {
    const root = await plant(traceOf("seen", "2026-06-11"));

    await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect([held(root, TRIAL), held(root, "state/raw/traces/pipeline-tests")]).toEqual([false, true]);
  });

  test("a trial root that still holds a file stays", async () => {
    const root = await plant(traceOf("seen", "2026-06-11"), traceOf("seen", "2026-09-10"));

    await runCommittedTask("trials", root, { today: TODAY, changes: LIVE });

    expect([held(root, `${TRIAL}/2026/06`), held(root, traceOf("seen", "2026-09-10"))]).toEqual([false, true]);
  });

  test("a pass that stops at its ceiling has already tidied what it deleted", async () => {
    const first = traceOf("seen", "2026-06-11");
    const second = traceOf("seen", "2026-06-12");
    const root = await plant(first, second);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: { ...LIVE, max_deletes_per_run: 1 } });

    expect([pass.taken, pass.resume_from, held(root, `${TRIAL}/2026/06/11`), held(root, second)]).toEqual([[first], second, false, true]);
  });

  test("a dry run tidies nothing", async () => {
    const path = traceOf("seen", "2026-06-11");
    const root = await plant(path);

    await runCommittedTask("trials", root, { today: TODAY });

    expect(held(root, path)).toBe(true);
  });
});

describe("what is taken, and what the task will not take", () => {
  test("a file inside two owned roots is one member, taken once", async () => {
    const path = `${TRIAL}/2026/06/12/2026-06-12-1-1-work-0.csv`;
    const root = await plant(path);

    const { pass } = await runCommittedTask("trials", root, { today: TODAY, changes: { ...LIVE, owns: [TRIAL, `${TRIAL}/2026/06/12`] } });

    expect(pass.taken).toEqual([path]);
  });

  test("a dated file whose name a record cannot hold stops the pass at it, with the files before it already taken", async () => {
    const before = traceOf("a", "2026-06-11");
    const odd = `${TRIAL}/2026/06/12/b c.jsonl`;
    const after = traceOf("d", "2026-06-13");
    const root = await plant(before, odd, after);

    const stopped = await runCommittedTask("trials", root, { today: TODAY, changes: LIVE }).then(() => null, (error: unknown) => error);

    expect(stopped).toBeInstanceOf(PruneInterruptedError);
    const { so_far: soFar } = stopped as PruneInterruptedError;
    expect([soFar.taken, soFar.stopped_because, soFar.fault]).toEqual([[before], "failed", "raised"]);
    expect([held(root, before), held(root, odd), held(root, after)]).toEqual([false, true, true]);
  });
});
