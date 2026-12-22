/** Is a shard whose paths break a rule refused with the word of that rule before anything is pushed, and does main stay as it was? Real git and a real checkout. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { projectLanding } from "../src/land-shard-commit";
import type { LandingShard } from "./build-landing-fixture";
import { AGED, KEPT, LANDING_TIMEOUT_MS, LandingWorld, OLD_TASK, RECORD, SEEDED, TODAY } from "./build-landing-fixture";
import { makeCheckout, removeCheckouts } from "./make-checkout";

const FOLDER_FILE = "state/old/newdir/x.txt";
const NEVER_THERE = "state/old/never-there.txt";
const READING = "state/raw/task-performance/2026/09/27/reading.parquet";
const EARLIER_READING = "state/raw/task-performance/2026/09/26/reading.parquet";
// A task that owns a raw folder, so a shard can write a file that is also handed in as a machine file.
const RAW_OWNER = { ...OLD_TASK, policy: { ...OLD_TASK.policy, owns: ["state/old", "state/raw/task-performance"] } };

// Nothing here is landed, so every case reads one checkout and one origin. The checkout holds a record, a reading, a folder
// nobody committed and a commit of its own that gives a tracked file the executable mode; `first` is the commit before that one.
let world: LandingWorld;
let shard: LandingShard;
let first: string;
let tipBefore: string;
beforeAll(async () => {
  world = await LandingWorld.create();
  shard = world.shard();
  first = world.revisionOf(shard);
  await world.plant(shard, { [RECORD]: '{"task": "old"}\n', [FOLDER_FILE]: "x\n", [READING]: "r\n" });
  world.git(shard.checkout, "update-index", "--chmod=+x", KEPT);
  world.git(shard.checkout, "commit", "--quiet", "-m", "a file that is not a plain data file");
  tipBefore = world.tip(shard);
});
afterAll(async () => {
  world.close();
  await removeCheckouts();
});

type Refusal = readonly [id: string, path: string | null];
type Work = Parameters<LandingWorld["land"]>[1];
type Options = Parameters<LandingWorld["land"]>[2];
// The options are made when the case runs, because one of them is the commit `beforeAll` made.
type Case = readonly [label: string, work: Work, options: () => Options, refusal: Refusal];

async function refusalOf(work: Work, options: Options): Promise<unknown> {
  const ending = projectLanding(await world.land(shard, work, options));
  return { stopped: ending.stopped_because, landing: ending.landing, check: ending.check === null ? null : [ending.check.id, ending.check.path] };
}

describe("a shard refused before anything is pushed", () => {
  const CASES: readonly Case[] = [
    ["whose checkout is not at the commit it says it ran on", { written: [RECORD] }, () => ({ revision: first }), ["not-on-revision", null]],
    ["that names a folder as a write, which would stand for every file inside it", { written: [RECORD, "state/old/newdir"] }, () => ({}), ["operation-is-folder", "state/old/newdir"]],
    ["that names a folder as a deletion", { written: [RECORD], deleted: ["state/dir"] }, () => ({}), ["operation-is-folder", "state/dir"]],
    ["that deleted a file its commit listing never held, which a task decided from something other than the commit", { written: [RECORD], deleted: [AGED] }, () => ({ listed: new Set() }), ["deletion-unlisted", AGED]],
    ["that deleted a file its listing holds and the commit does not", { written: [RECORD], deleted: [NEVER_THERE] }, () => ({}), ["deletion-unlisted", NEVER_THERE]],
    ["that writes a file its tasks do not own, whatever a task handed back", { written: [RECORD, "README.md"] }, () => ({}), ["path-outside-claims", "README.md"]],
    ["that deletes a file its tasks do not own", { written: [RECORD], deleted: ["README.md"] }, () => ({}), ["path-outside-claims", "README.md"]],
    ["that writes a file the commit holds as something other than a plain data file", { written: [RECORD, KEPT] }, () => ({}), ["landing-integrity", KEPT]],
    ["that carries a machine file outside the raw folders of its day", { written: [RECORD], evidence: { day: TODAY, paths: [EARLIER_READING] } }, () => ({}), ["landing-integrity", EARLIER_READING]],
    ["that carries as a machine file one it also writes, which would replace what main holds", { written: [RECORD, READING], evidence: { day: TODAY, paths: [READING] } }, () => ({ tasks: [RAW_OWNER] }), ["landing-integrity", READING]],
  ];

  test.each(CASES)("%s", async (_label, work, options, [id, path]) => {
    expect(await refusalOf(work, options())).toEqual({ stopped: "check-refused", landing: null, check: [id, path] });
    expect([world.tip(shard), world.onOrigin(shard, RECORD)]).toEqual([tipBefore, null]);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard that cannot be landed at all", () => {
  test("is refused when its folder is not a checkout, which has no commit to name", async () => {
    const loose = await makeCheckout({
      "config/data-delivery.json": SEEDED["config/data-delivery.json"] ?? "", "config/push-retry.json": SEEDED["config/push-retry.json"] ?? "",
      [RECORD]: '{"task": "old"}\n',
    });

    const ending = projectLanding(await world.land({ origin: shard.origin, checkout: loose }, { written: [RECORD] }, { revision: first }));

    expect(ending).toMatchObject({ landing: null, stopped_because: "check-refused", check: { id: "not-on-revision", path: null } });
  }, LANDING_TIMEOUT_MS);

  test.each<readonly [label: string, work: Work]>([
    ["a record that is not one of the files it writes", { written: ["state/old/x.txt"] }],
    ["a file it both writes and deletes", { written: [RECORD, AGED], deleted: [AGED] }],
  ])("is raised as a defect for %s, before git is asked anything", async (_label, work) => {
    await expect(world.land(shard, work)).rejects.toThrow(TypeError);
  }, LANDING_TIMEOUT_MS);
});
