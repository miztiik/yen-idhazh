/** Which run blocks does the digest-fragments task take, and what does it never touch? */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { TaskInputError } from "../src/declare-task-errors";
import { addUtcDays } from "../src/name-utc-periods";
import { makeCheckout, makeFolder, plantFiles, removeCheckouts } from "./make-checkout";
import { runCommittedTask } from "./build-committed-task-run";

afterAll(removeCheckouts);

const TODAY = "2027-11-15";
// The committed window keeps today and the 5 days before it: the day it names is the first one kept.
const FIRST_KEPT = addUtcDays(TODAY, -5);

const dayFolder = (day: string): string => `state/digest-fragments/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}`;
const block = (day: string, run = "1"): string => `${dayFolder(day)}/${day}-${run}.json`;
const held = (root: string, path: string): boolean => existsSync(join(root, ...path.split("/")));
const PUBLISHED = "frontend/public/digest/2020/01/01/digest.json";

describe("a day past the window", () => {
  test("loses every block, the first kept day keeps its own, the folders it empties go and a published day is never touched", async () => {
    const gone = [block(addUtcDays(FIRST_KEPT, -1), "1"), block(addUtcDays(FIRST_KEPT, -1), "2")];
    const root = await makeCheckout({ ...Object.fromEntries([...gone, block(FIRST_KEPT)].map(path => [path, "{}\n"])), [PUBLISHED]: "{}\n" });

    const { pass } = await runCommittedTask("digest-fragments", root, { today: TODAY, changes: { dry_run: false } });

    expect(pass.taken).toEqual(gone);
    expect(gone.map(path => held(root, path))).toEqual([false, false]);
    expect(held(root, dayFolder(addUtcDays(FIRST_KEPT, -1)))).toBe(false);
    expect([held(root, block(FIRST_KEPT)), held(root, PUBLISHED)]).toEqual([true, true]);
  });

  test("takes the year and the month with its last block, and never the ledger's own root", async () => {
    const old = block("2025-03-01");
    const root = await makeCheckout({ [old]: "{}\n" });

    await runCommittedTask("digest-fragments", root, { today: TODAY, periodRange: ["2025-03-01", "2025-03-01"], changes: { dry_run: false } });

    expect([held(root, old), held(root, "state/digest-fragments/2025"), held(root, "state/digest-fragments")]).toEqual([false, false, true]);
  });

  test("a dry run names every block and leaves it, and weighs it from the listing", async () => {
    const oldDay = addUtcDays(FIRST_KEPT, -400);
    const root = await makeCheckout({ [block(oldDay)]: "{}\n" });

    const { pass } = await runCommittedTask("digest-fragments", root, { today: TODAY, periodRange: [oldDay, oldDay], changes: { dry_run: true } });

    expect([pass.dry_run, pass.taken, pass.bytes_freed, held(root, block(oldDay))]).toEqual([true, [block(oldDay)], 3, true]);
  });
});

describe("a scheduled wake looks only inside its lookback", () => {
  test("takes the days before the first kept day that the lookback reaches, and leaves an older one for a named range", async () => {
    const reached = block(addUtcDays(FIRST_KEPT, -8));
    const beyond = block(addUtcDays(FIRST_KEPT, -9));
    const root = await makeCheckout({ [reached]: "{}\n", [beyond]: "{}\n" });

    const { pass } = await runCommittedTask("digest-fragments", root, { today: TODAY, wake: true, changes: { dry_run: false } });

    expect(pass.taken).toEqual([reached]);
    expect(held(root, beyond)).toBe(true);
  });

  test("an empty named range and an empty scheduled window end with different words", async () => {
    const root = await makeFolder();

    const named = await runCommittedTask("digest-fragments", root, { today: TODAY, periodRange: ["2024-08-01", "2024-08-02"] });
    const scheduled = await runCommittedTask("digest-fragments", root, { today: TODAY, wake: true });

    expect([named.pass.idle_outcome, scheduled.pass.idle_outcome]).toEqual(["outside-range", "not-due"]);
  });
});

describe("a backlog range a person names is held to what a backlog may name", () => {
  const refused = async (root: string, range: [string, string], changes: Record<string, unknown> = {}) =>
    runCommittedTask("digest-fragments", root, { today: TODAY, periodRange: range, changes }).then(() => null, (error: unknown) => error);

  test.each<[string, [string, string], Record<string, unknown>, string]>([
    ["starts after it ends", ["2025-03-02", "2025-03-01"], {}, "digest-fragments backlog range starts after it ends"],
    ["reaches the first kept day", ["2025-03-01", FIRST_KEPT], {}, "digest-fragments backlog range must end before the kept-day boundary"],
    ["is named for a window that keeps every day", ["2025-03-01", "2025-03-02"], { window: { unit: "forever" } }, "digest-fragments backlog range must end before the kept-day boundary"],
    ["names months", ["2025-02", "2025-03"], {}, "digest-fragments backlog range names its ends as YYYY-MM-DD days"],
  ])("a range that %s is refused, whatever the tree holds", async (_label, range, changes, message) => {
    const root = await makeCheckout({ [block("2025-03-01")]: "{}\n" });

    const error = await refused(root, range, changes);

    expect(error).toBeInstanceOf(TaskInputError);
    expect((error as Error).message).toBe(message);
    expect(held(root, block("2025-03-01"))).toBe(true);
  });

  test("a range is refused even when the commit holds no tree to walk", async () => {
    expect(await refused(await makeFolder(), ["2025-03-02", "2025-03-01"])).toBeInstanceOf(TaskInputError);
  });
});

describe("the size the task records", () => {
  test("is what the days its window keeps weigh, older blocks aside, and empty for a window that keeps every day", async () => {
    const root = await makeCheckout({ [block(FIRST_KEPT)]: "{}\n", [block(TODAY)]: "{ }\n", [block(addUtcDays(FIRST_KEPT, -1))]: "{}\n" });

    const kept = await runCommittedTask("digest-fragments", root, { today: TODAY, wake: true });
    const forever = await runCommittedTask("digest-fragments", root, { today: TODAY, wake: true, changes: { window: { unit: "forever" } } });

    expect([kept.pass.stored_bytes, forever.pass.stored_bytes]).toEqual([7, null]);
  });
});

describe("what the task never opens", () => {
  test("a file that sits in no day folder is no block", async () => {
    const day = addUtcDays(FIRST_KEPT, -2);
    const root = await makeCheckout({ [block(day)]: "{}\n", "state/digest-fragments/README.md": "kept\n" });
    await plantFiles(root, { [`state/digest-fragments/${day.slice(0, 4)}/${day.slice(5, 7)}/stray.json`]: "kept\n" });

    const { pass } = await runCommittedTask("digest-fragments", root, { today: TODAY, changes: { dry_run: false } });

    expect(pass.taken).toEqual([block(day)]);
    expect(held(root, "state/digest-fragments/README.md")).toBe(true);
  });
});
