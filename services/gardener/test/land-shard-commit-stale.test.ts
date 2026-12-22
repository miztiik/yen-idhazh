/** Does a shard whose paths main changed after its commit land nothing, name the paths it was stale on without downloading a file, and say how many there were? Real git, partial clones and a real retention task. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { TaskContext } from "../src/declare-task-context";
import { projectLanding } from "../src/land-shard-commit";
import { CommitCheckout, readCommitListing } from "../src/read-commit-listing";
import { TRACES_TASK } from "../src/run-traces-retention";
import { createGitRunner } from "../src/run-git";
import { GIT_SHA, RUN_ID, committedPolicy } from "./build-committed-task-run";
import { lazyFetches, originTrees } from "./build-git-sandbox";
import { AGED, KEPT, LANDING_TIMEOUT_MS, LandingWorld, RECORD, SEEDED } from "./build-landing-fixture";
import { removeCheckouts } from "./make-checkout";
import { recordGardenerEvents } from "./record-gardener-events";

const WAKE = "2027-11-15";
const OLD_TRACE = "state/traces/2027/11/07/2027-11-07-1-1-work-00.jsonl";
// Two hundred names of about a hundred characters fill more than one group of pathspecs in every program that reads them.
const MANY = Array.from({ length: 200 }, (_, index) => `state/old/${"x".repeat(80)}-${String(index).padStart(3, "0")}.txt`);
// Every file holds different bytes, so a file a partial clone never downloaded cannot be mistaken for one it did.
const FILES: Record<string, string> = {
  ...SEEDED,
  [OLD_TRACE]: '{"old":"trace"}\n',
  "state/traces/2027/11/14/2027-11-14-1-1-work-00.jsonl": '{"new":"trace"}\n',
  ...Object.fromEntries(MANY.map((path, index) => [path, `old ${index}\n`])),
};

let world: LandingWorld;
beforeAll(async () => {
  world = await LandingWorld.create(FILES);
});
afterAll(async () => {
  world.close();
  await removeCheckouts();
});

describe("a shard whose paths main changed after its commit", () => {
  test("lands nothing, not even its record, and downloads no file to find it out: a partial clone that ran the traces task live", async () => {
    const shard = world.partialShard("config");
    const trace = `${shard.checkout}.trace`;
    const policy = committedPolicy("traces", { dry_run: false });
    const git = new CommitCheckout(createGitRunner(shard.checkout, { env: { ...world.sandbox.env, GIT_TRACE: trace } }));
    const listing = await readCommitListing({
      checkout: git, repoRoot: shard.checkout, folders: policy.owns, periodPaths: policy.owns, trees: originTrees(world.sandbox, shard.origin).read,
    });
    const context: TaskContext = {
      repo_root: shard.checkout, today: WAKE, policy, run_id: RUN_ID, attempt: 1, job: "run-tasks", shard: 0, git_sha: GIT_SHA,
      owned_folders: [...await git.committedFolders(policy.owns)], listing, first_ledger_year: "2026", operator_range: null, period_range: null,
      time_left_ms: () => null,
    };
    const pass = await TRACES_TASK.run(context, recordGardenerEvents().emit);
    expect(pass.taken).toEqual([OLD_TRACE]);
    await world.plant(shard, { [RECORD]: '{"task": "traces"}\n' });
    const mover = world.advance(shard, { write: { [OLD_TRACE]: "main rewrote it\n" } }, "main changed a trace the shard also deletes");

    const landed = await world.land(shard, { written: [RECORD], deleted: pass.taken }, {
      trace, listed: listing.listed(), tasks: [{ name: TRACES_TASK.name, policy, ownedLedgers: TRACES_TASK.ownedLedgers }],
    });

    expect(projectLanding(landed)).toEqual({
      landing: "stale", commit: null, push_try: 1, stale_paths: [OLD_TRACE], stale_count: 1, stopped_because: null, check: null,
    });
    expect([world.tip(shard), world.onOrigin(shard, RECORD), world.onOrigin(shard, OLD_TRACE)]).toEqual([mover, null, "main rewrote it\n"]);
    expect(lazyFetches(trace)).toBe(0);
    expect(existsSync(join(shard.checkout, ...OLD_TRACE.split("/")))).toBe(false);
  }, LANDING_TIMEOUT_MS);

  test("is stale too when it wrote the file main changed, and lands none of its other changes either", async () => {
    const shard = world.shard();
    const mover = world.advance(shard, { write: { [KEPT]: "newer, on main\n" } }, "main changed a file the shard also writes");
    await world.plant(shard, { [RECORD]: '{"task": "old"}\n', [KEPT]: "older, from the shard\n" });
    world.remove(shard, AGED);

    const landed = await world.land(shard, { written: [RECORD, KEPT], deleted: [AGED] });

    expect(projectLanding(landed)).toEqual({ landing: "stale", commit: null, push_try: 1, stale_paths: [KEPT], stale_count: 1, stopped_because: null, check: null });
    expect([world.tip(shard), world.onOrigin(shard, KEPT), world.onOrigin(shard, AGED), world.onOrigin(shard, RECORD)]).toEqual([mover, "newer, on main\n", "aged\n", null]);
  }, LANDING_TIMEOUT_MS);

  test("names the first twenty of the paths, in path order, and counts them all, though the names do not fit one command", async () => {
    const shard = world.shard();
    world.remove(shard, ...MANY);
    await world.plant(shard, { [RECORD]: '{"task": "old"}\n' });
    // The first of them, which sorts into the first group, twenty-three of the next, and the last, which sorts into the last.
    const changed = [...MANY.slice(0, 24), MANY[199] ?? ""];
    const mover = world.advance(shard, { write: Object.fromEntries(changed.map(path => [path, "main changed it\n"])) }, "main changed 25 of the 200 paths the shard deletes");

    const landed = await world.land(shard, { written: [RECORD], deleted: MANY });

    expect(projectLanding(landed)).toEqual({
      landing: "stale", commit: null, push_try: 1, stale_paths: changed.slice(0, 20), stale_count: 25, stopped_because: null, check: null,
    });
    expect([world.tip(shard), world.onOrigin(shard, RECORD), world.onOrigin(shard, AGED)]).toEqual([mover, null, "aged\n"]);
  }, LANDING_TIMEOUT_MS);
});
