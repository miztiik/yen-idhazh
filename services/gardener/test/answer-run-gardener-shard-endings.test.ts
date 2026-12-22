/** Does the shard route say each way a shard can end short of landing, and refuse a config it cannot read, before any task has deleted anything? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createPass } from "../src/declare-task-pass";
import { GithubUnreachableError } from "../src/declare-task-errors";
import { MAX_SHARD_TASKS } from "../src/declare-run-gardener-shard";
import type { ServedTask } from "../src/declare-task-function";
import { OLD_DAYS_TASK, HOSTILE_MESSAGE, WANDERER_TASK } from "./build-fixture-tasks";
import { buildConfigFile, buildDeclaration } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { COMMITTED_CONFIG } from "./build-gardener-service";
import { LANDING_TIMEOUT_MS } from "./build-landing-fixture";
import { pinClock } from "./build-shard-garden";
import { dayFile, ranOf, refusedOf, ShardWorld } from "./build-shard-world";
import type { Garden } from "./build-shard-world";
import { removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const days = { unit: "days", value: 3 } as const;
const retention = (changes: Declaration): Declaration => buildDeclaration("retention", "active", { window: days, lookback: 26, max_deletes_per_run: null, ...changes });
const OLD_DAYS = retention({ dry_run: false, owns: ["state/old-days"] });
const AGED = dayFile("state/old-days", "2026-09-19");
const STATE = { [AGED]: "aged\n", [dayFile("state/old-days", "2026-09-26")]: "fresh\n" };

function worldOf(garden: Garden): { get: () => ShardWorld } {
  let world: ShardWorld | undefined;
  beforeAll(async () => { world = await ShardWorld.create(garden); });
  afterAll(() => { world?.close(); });
  return { get: () => { if (world === undefined) throw new Error("the world is not built yet"); return world; } };
}

const pausedRegistry = (): string => {
  const registry = JSON.parse(readFileSync(join(COMMITTED_CONFIG, "ledgers.json"), "utf8")) as { families: { lifecycle_status: string; ledgers: { name: string }[] }[] };
  for (const family of registry.families) if (family.ledgers.some(ledger => ledger.name === "gardener")) family.lifecycle_status = "paused";
  return JSON.stringify(registry);
};

const scripted = (changes: Partial<Parameters<typeof createPass>[0]>): ServedTask => ({
  kind: "retention", ownedLedgers: [],
  run: async context => createPass({
    collection: "scripted", since: null, until: null, ceiling: null, dry_run: context.policy.dry_run, seen: 0, selected: 0, taken: [], bytes_freed: 0,
    stopped_because: "exhausted", resume_from: null, ...changes,
  }),
});

describe("a shard a check refuses", () => {
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 6 });

  test("because its own family takes no record is refused as record-not-filed after its tasks ran, which it still says, and lands nothing", async () => {
    const world = held.get();
    const shard = world.shard();
    await world.world.plant(shard, { "config/ledgers.json": pausedRegistry() });

    const asked = await world.ask(shard);

    expect(ranOf(asked)).toMatchObject({
      landing: null, stopped_because: "check-refused", check: { id: "record-not-filed", task: null, path: null }, record: null,
      finished: [{ task: "old-days", outcome: "done", taken_count: 1 }],
    });
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
    expect(asked.events.map(event => event.type)).toContain("gardener_task_finished");
  }, LANDING_TIMEOUT_MS);

  test("because a task deleted a file the commit never listed is refused as deletion-unlisted, naming it, with the record filed and nothing landed", async () => {
    const world = held.get();
    const shard = world.shard();
    const unlisted = dayFile("state/old-days", "2026-09-18");
    const before = world.world.tip(shard);

    const asked = await world.ask(shard, { tables: () => ({ named: { "old-days": scripted({ taken: [unlisted], seen: 1, selected: 1, bytes_freed: 1 }) }, shared: {} }) });
    const reply = ranOf(asked);

    expect(reply).toMatchObject({ landing: null, stopped_because: "check-refused", check: { id: "deletion-unlisted", task: null, path: unlisted }, finished: [{ task: "old-days", taken_count: 1 }] });
    expect(reply.record).toMatch(/^state\/raw\/gardener\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/);
    expect(world.world.tip(shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);
});

describe("a task that reaches outside what it owns", () => {
  const THEIRS = dayFile("state/neighbour", "2026-09-19");
  const held = worldOf({
    tasks: { wanderer: retention({ dry_run: true, owns: ["state/mine"], reads: ["state/neighbour"] }), "zz-live": OLD_DAYS },
    state: { ...STATE, [dayFile("state/mine", "2026-09-19")]: "mine\n", [THEIRS]: "theirs\n" }, attempts: 6,
  });

  test("stops the shard as path-not-owned, naming the task and the path, before the next task runs and before anything lands", async () => {
    const world = held.get();
    const shard = world.shard();
    const tables = () => ({ named: { wanderer: WANDERER_TASK, "zz-live": OLD_DAYS_TASK }, shared: {} });

    const asked = await world.ask(shard, { tables });
    const reply = ranOf(asked);

    expect(reply).toMatchObject({ landing: null, stopped_because: "check-refused", check: { id: "path-not-owned", task: "wanderer", path: THEIRS }, record: null, tasks: ["wanderer", "zz-live"] });
    expect(reply.finished.map(each => [each.task, each.outcome])).toEqual([["wanderer", "dry-run"]]);
    // The task after it never began, and nothing of it was landed or deleted.
    expect(asked.events.filter(event => event.type === "gardener_task_planned")).toHaveLength(1);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
    expect(await Bun.file(join(shard.checkout, ...AGED.split("/"))).exists()).toBe(true);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard that stops with an exception", () => {
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 6 });

  test("because GitHub's tree metadata cannot be read stops as listing-failed, naming the exception's type and place, before any task ran", async () => {
    const world = held.get();
    const shard = world.partialShard("config");
    const before = world.world.tip(shard);

    const asked = await world.ask(shard, { trees: async () => { throw new GithubUnreachableError(); } });
    const reply = ranOf(asked);

    expect(reply).toMatchObject({ landing: null, stopped_because: "listing-failed", error: "GithubUnreachableError", finished: [], record: null, check: null });
    expect(reply.where).toMatch(/^src\/[a-z-]+\.ts:\d+$/);
    expect([asked.lines, world.world.tip(shard)]).toEqual([[], before]);
  }, LANDING_TIMEOUT_MS);

  test("because the code is wrong stops as crashed, naming the exception's type alone and never what it said, and lands nothing", async () => {
    const world = held.get();
    const shard = world.shard();
    const before = world.world.tip(shard);
    // The instant the shard's work ended is read after the last task, so a clock that fails stops the shard there.
    const clock = { ...pinClock(), now: (): number => { throw new RangeError(HOSTILE_MESSAGE); } };

    const asked = await world.ask(shard, { clock });
    const reply = ranOf(asked);

    expect(reply).toMatchObject({ landing: null, stopped_because: "crashed", error: "RangeError", finished: [], record: null, check: null });
    expect(JSON.stringify([asked.answer, asked.lines]).includes("example.invalid")).toBe(false);
    expect(world.world.tip(shard)).toBe(before);
  }, LANDING_TIMEOUT_MS);
});

describe("a config the shard cannot read", () => {
  const held = worldOf({ tasks: { "old-days": OLD_DAYS }, state: STATE, attempts: 6 });
  const configRefused = (file: string, rule: string | RegExp) => ({ code: "CONFIG_REFUSED", declaration: { file, rule: typeof rule === "string" ? rule : expect.stringMatching(rule) } });
  const GARDENER_CONFIG = "config/gardener/config/idhazh_gardener.json";
  // The Gardener config the world wrote, with a time budget of this many minutes, and the service settings with this wait.
  const withBudget = (minutes: number) => JSON.stringify({ ...buildConfigFile(1, ["old-days"]), attempts: 6, max_shard_minutes: minutes });
  const withWait = (milliseconds: number) => JSON.stringify({ ...JSON.parse(readFileSync(join(COMMITTED_CONFIG, "gardener-service.json"), "utf8")), shard_timeout_ms: milliseconds });

  test.each([
    ["a declaration that breaks its contract", { "config/gardener/old-days.json": JSON.stringify({ ...OLD_DAYS, kind: "nothing" }) }, [], "config/gardener/old-days.json", "invalid_union@kind"],
    ["a registry that breaks its contract", { "config/ledgers.json": "{}" }, [], "config/ledgers.json", "ledger-registry-breaks-contract"],
    ["a retry policy that is missing", {}, ["config/push-retry.json"], "config/push-retry.json", "missing"],
    ["a retry policy that is not JSON", { "config/push-retry.json": "{" }, [], "config/push-retry.json", "not-json"],
    ["a committer identity that breaks its contract", { "config/data-delivery.json": JSON.stringify({ name: "Somebody" }) }, [], "config/data-delivery.json", /^[a-z_]+@/],
    ["service settings that are missing", {}, ["config/gardener-service.json"], "config/gardener-service.json", "missing"],
    ["a time budget equal to the owner's wait", { [GARDENER_CONFIG]: withBudget(1), "config/gardener-service.json": withWait(60_000) }, [], GARDENER_CONFIG, "shard-budget-past-owner-timeout"],
    ["a time budget past the owner's wait", { [GARDENER_CONFIG]: withBudget(2), "config/gardener-service.json": withWait(60_000) }, [], GARDENER_CONFIG, "shard-budget-past-owner-timeout"],
  ])("%s is CONFIG_REFUSED naming the file, before any task has run", async (_name, planted, removed, file, rule) => {
    const world = held.get();
    const shard = world.shard();
    await world.world.plant(shard, planted);
    world.world.remove(shard, ...removed);

    const asked = await world.ask(shard);

    expect(refusedOf(asked)).toMatchObject(configRefused(file, rule));
    expect([asked.lines, asked.held]).toEqual([[], 0]);
    expect(world.world.onOrigin(shard, AGED)).toBe("aged\n");
    expect(await Bun.file(join(shard.checkout, ...AGED.split("/"))).exists()).toBe(true);
  }, LANDING_TIMEOUT_MS);

  test("a shard of more tasks than a reply can describe is refused as a config that deals too few shards, before it runs", async () => {
    const world = held.get();
    const shard = world.shard();
    const names = Array.from({ length: MAX_SHARD_TASKS + 1 }, (_, index) => `task-${index}`);
    await world.world.plant(shard, {
      "config/gardener/config/idhazh_gardener.json": JSON.stringify(buildConfigFile(1, names)),
      ...Object.fromEntries(names.map(name => [`config/gardener/${name}.json`, JSON.stringify(retention({ dry_run: true, owns: [`state/${name}`] }))])),
    });

    const asked = await world.ask(shard);

    expect(refusedOf(asked)).toMatchObject(configRefused("config/gardener/config/idhazh_gardener.json", "too_small@shards"));
    expect([asked.lines, asked.held]).toEqual([[], 0]);
  }, LANDING_TIMEOUT_MS);
});

describe("a shard's download budget", () => {
  const BIG = 1_258_291;
  const FILE = dayFile("state/big", "2026-09-19");
  const held = worldOf({
    tasks: { "old-days": retention({ dry_run: true, owns: ["state/big"] }) }, state: { [FILE]: "b".repeat(BIG) }, attempts: 6, config: { max_downloaded_mb: 1 },
  });
  // A task that reads the folder it owns, which a partial clone downloads on demand.
  const reading: ServedTask = {
    kind: "retention", ownedLedgers: [],
    run: async context => {
      const [folder = ""] = context.owned_folders;
      await (await context.listing.name([folder])).fetch([folder]);
      return createPass({
        collection: folder, since: null, until: null, ceiling: null, dry_run: true, seen: 0, selected: 0, taken: [], bytes_freed: 0, stopped_because: "exhausted", resume_from: null,
      });
    },
  };

  test("passed by what the tasks download is said, and the record is still filed and landed, because the bytes are paid for by then", async () => {
    const world = held.get();
    const shard = world.partialShard("config");

    const reply = ranOf(await world.ask(shard, { tables: () => ({ named: { "old-days": reading }, shared: {} }) }));

    expect(reply).toMatchObject({ landing: "landed", over_budget: true, downloaded_bytes: BIG, max_downloaded_mb: 1 });
    expect(reply.record).toMatch(/^state\/raw\/gardener\/2026\/09\/27\/[0-9a-f-]{36}\.parquet$/);
    expect(world.world.onOrigin(shard, reply.record ?? "")).not.toBeNull();
  }, LANDING_TIMEOUT_MS);
});
