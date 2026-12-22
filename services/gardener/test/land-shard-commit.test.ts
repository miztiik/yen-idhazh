/** Does a shard's commit come to rest on main as the word it earned, however the push race goes? Real git, a real origin that refuses or races through its own hooks. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { projectLanding } from "../src/land-shard-commit";
import {
  AGED, IDENTITY, KEPT, LANDING_TIMEOUT_MS, LandingWorld, MESSAGE, MOVE_MAIN_ONCE_THEN_REFUSE, MOVE_MAIN_THEN_REFUSE, RECORD, TODAY,
} from "./build-landing-fixture";
import { shellPath } from "./build-history-repository";
import { removeCheckouts } from "./make-checkout";

let world: LandingWorld;
beforeAll(async () => {
  world = await LandingWorld.create();
});
afterAll(async () => {
  world.close();
  await removeCheckouts();
});

const RECORD_TEXT = '{"task": "old"}\n';
const ENDING = { stale_paths: [], stale_count: 0, stopped_because: null, check: null } as const;

describe("a shard that comes to rest on main", () => {
  test("lands its writes and its deletions as one commit by the committed identity, and nothing else changes", async () => {
    const shard = world.shard();
    await world.plant(shard, { [RECORD]: RECORD_TEXT });
    world.remove(shard, AGED);

    const landed = await world.land(shard, { written: [RECORD], deleted: [AGED] });

    expect(projectLanding(landed)).toEqual({ ...ENDING, landing: "landed", commit: world.tip(shard), push_try: 1 });
    expect([world.onOrigin(shard, RECORD), world.onOrigin(shard, AGED), world.onOrigin(shard, KEPT)]).toEqual([RECORD_TEXT, null, "kept\n"]);
    const who = `${IDENTITY.name} <${IDENTITY.email}>`;
    expect(world.git(shard.origin, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s", "main").trim()).toBe(`${who}|${who}|${MESSAGE}`);
    expect(world.git(shard.origin, "rev-list", "--count", "main").trim()).toBe("2");
  }, LANDING_TIMEOUT_MS);

  test("keeps the change of a tip that moved on a path it does not touch, and lands its own on top", async () => {
    const shard = world.shard();
    const mover = world.advance(shard, { write: { "docs/moved.md": "the other shard\n" } }, "another shard landed first");
    await world.plant(shard, { [RECORD]: RECORD_TEXT });
    world.remove(shard, AGED);

    const landed = await world.land(shard, { written: [RECORD], deleted: [AGED] });

    expect(projectLanding(landed)).toMatchObject({ landing: "landed", commit: world.tip(shard), push_try: 1 });
    expect([world.onOrigin(shard, "docs/moved.md"), world.onOrigin(shard, RECORD), world.onOrigin(shard, AGED)]).toEqual(["the other shard\n", RECORD_TEXT, null]);
    expect(world.git(shard.origin, "rev-list", "--parents", "-n", "1", "main").trim().split(" ")[1]).toBe(mover);
  }, LANDING_TIMEOUT_MS);

  test("keeps the other writer's change and its own when the first push loses the race, and lands on the second try", async () => {
    const shard = world.shard();
    const [racer] = world.race(shard, 1);
    world.hook(shard, "pre-receive", MOVE_MAIN_ONCE_THEN_REFUSE);
    await world.plant(shard, { [RECORD]: RECORD_TEXT });
    world.remove(shard, AGED);

    const landed = await world.land(shard, { written: [RECORD], deleted: [AGED] }, { attempts: 2 });

    expect(projectLanding(landed)).toMatchObject({ landing: "landed", commit: world.tip(shard), push_try: 2 });
    expect([world.onOrigin(shard, "docs/race-1.md"), world.onOrigin(shard, RECORD), world.onOrigin(shard, AGED)]).toEqual(["writer 1\n", RECORD_TEXT, null]);
    expect(world.git(shard.origin, "rev-parse", "main^").trim()).toBe(racer ?? "");
  }, LANDING_TIMEOUT_MS);

  test("runs the git commands the delivery starts with lazy fetching off, and puts the setting back", async () => {
    const shard = world.shard();
    const seen = `${shard.checkout}.lazy-fetch`;
    // A pre-push hook runs inside the push the delivery starts, so it sees the environment that push was given.
    writeFileSync(join(shard.checkout, ".git", "hooks", "pre-push"), `#!/bin/sh\ncat >/dev/null\necho "\${GIT_NO_LAZY_FETCH:-unset}" >> "${shellPath(seen)}"\n`, { mode: 0o755 });
    await world.plant(shard, { [RECORD]: RECORD_TEXT });

    const landed = await world.land(shard, { written: [RECORD] });

    expect(projectLanding(landed)).toMatchObject({ landing: "landed" });
    expect(readFileSync(seen, "utf8").trim()).toBe("1");
    expect(process.env.GIT_NO_LAZY_FETCH).toBeUndefined();
  }, LANDING_TIMEOUT_MS);

  test("counts a write whose bytes main already holds as landed, and puts only the rest in its commit", async () => {
    const shard = world.shard();
    await world.plant(shard, { [RECORD]: RECORD_TEXT });

    const landed = await world.land(shard, { written: [RECORD, KEPT] });

    expect(projectLanding(landed)).toMatchObject({ landing: "landed", push_try: 1 });
    expect(world.git(shard.origin, "show", "--name-only", "--format=", "main").trim().split("\n")).toEqual([RECORD]);
  }, LANDING_TIMEOUT_MS);

  test("finds a second run of the same shard already on main, and leaves the tree and the history as the first left them", async () => {
    const shard = world.shard();
    await world.plant(shard, { [RECORD]: RECORD_TEXT });
    world.remove(shard, AGED);
    await world.land(shard, { written: [RECORD], deleted: [AGED] });
    const [tip, commits, tree] = [world.tip(shard), world.git(shard.origin, "rev-list", "--count", "main"), world.git(shard.origin, "rev-parse", "main^{tree}")];

    const again = await world.land(shard, { written: [RECORD], deleted: [AGED] });

    expect(projectLanding(again)).toEqual({ ...ENDING, landing: "already-on-main", commit: tip, push_try: 1 });
    expect([world.git(shard.origin, "rev-list", "--count", "main"), world.git(shard.origin, "rev-parse", "main^{tree}")]).toEqual([commits, tree]);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard that does not come to rest on main", () => {
  test("is refused by main at every try, and lands nothing", async () => {
    const shard = world.shard();
    world.hook(shard, "pre-receive", "exit 1");
    const before = world.tip(shard);
    await world.plant(shard, { [RECORD]: RECORD_TEXT });

    const landed = await world.land(shard, { written: [RECORD] }, { attempts: 2 });

    expect(projectLanding(landed)).toEqual({ ...ENDING, landing: "refused", commit: null, push_try: 2 });
    expect([world.tip(shard), world.onOrigin(shard, RECORD)]).toEqual([before, null]);
  }, LANDING_TIMEOUT_MS);

  test("loses to other writers at every try, and lands nothing while their commits stay on main", async () => {
    const shard = world.shard();
    const [, second] = world.race(shard, 2);
    world.hook(shard, "pre-receive", MOVE_MAIN_THEN_REFUSE);
    await world.plant(shard, { [RECORD]: RECORD_TEXT });

    const landed = await world.land(shard, { written: [RECORD] }, { attempts: 2 });

    expect(projectLanding(landed)).toEqual({ ...ENDING, landing: "lost", commit: null, push_try: 2 });
    expect([world.tip(shard), world.onOrigin(shard, RECORD)]).toEqual([second ?? "", null]);
  }, LANDING_TIMEOUT_MS);

  test("is refused as a second record at the same path with other bytes, and the first record stays", async () => {
    const shard = world.shard();
    await world.plant(shard, { [RECORD]: RECORD_TEXT });
    await world.land(shard, { written: [RECORD] });
    await world.plant(shard, { [RECORD]: '{"task": "somebody else"}\n' });

    const landed = await world.land(shard, { written: [RECORD] });

    expect(projectLanding(landed)).toEqual({
      landing: null, commit: null, push_try: null, stale_paths: [], stale_count: 0, stopped_because: "check-refused",
      check: { id: "landing-integrity", task: null, path: RECORD },
    });
    expect(world.onOrigin(shard, RECORD)).toBe(RECORD_TEXT);
  }, LANDING_TIMEOUT_MS);

  test("is refused for a machine file main already holds with other bytes, and that file stays", async () => {
    const shard = world.shard();
    const reading = "state/raw/task-performance/2026/09/27/reading.parquet";
    world.advance(shard, { write: { [reading]: "another run's reading\n" } }, "a reading landed first");
    await world.plant(shard, { [RECORD]: RECORD_TEXT, [reading]: "this run's reading\n" });

    const landed = await world.land(shard, { written: [RECORD], evidence: { day: TODAY, paths: [reading] } });

    expect(projectLanding(landed)).toMatchObject({ landing: null, stopped_because: "check-refused", check: { id: "landing-integrity", path: reading } });
    expect([world.onOrigin(shard, reading), world.onOrigin(shard, RECORD)]).toEqual(["another run's reading\n", null]);
  }, LANDING_TIMEOUT_MS);

  test("is refused for a write git would not stage because a .gitignore pattern matches it, and lands not even its record", async () => {
    const shard = world.shard();
    const ignored = "state/old/note.skip";
    await world.plant(shard, { [RECORD]: RECORD_TEXT, [ignored]: "ignored\n" });
    const before = world.tip(shard);

    const landed = await world.land(shard, { written: [RECORD, ignored] });

    expect(projectLanding(landed)).toMatchObject({ landing: null, stopped_because: "check-refused", check: { id: "landing-integrity", path: ignored } });
    expect([world.tip(shard), world.onOrigin(shard, RECORD)]).toEqual([before, null]);
  }, LANDING_TIMEOUT_MS);
});
