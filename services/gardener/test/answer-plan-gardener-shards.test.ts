/** Does the plan route answer a command with the plan the committed declarations make, and refuse what it must by the right code and, for a config, the file and rule? */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GARDENER_SCHEMA_VERSION, GardenerRefusalSchema } from "../src/declare-gardener-protocol";
import type { GardenerRouteContext } from "../src/declare-gardener-route";
import { planGardenerShardsRoute } from "../src/answer-plan-gardener-shards";
import { PlanGardenerShardsResultSchema } from "../src/declare-plan-gardener-shards";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildConfigFile, buildDeclaration, writeCommittedFile, writeGarden } from "./build-gardener-config";
import { buildPlanStartup, COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots, REPOSITORY_ROOT } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false };
const PROOF = { event: "workflow_dispatch", telemetry_proof: true, force: false };
const FORCED_PROOF = { ...PROOF, force: true };
// Text no reply may repeat: what a committed file said is never part of a refusal.
const MARKER = "marker-text-from-the-file";
const startup = buildPlanStartup();
const signal = new AbortController().signal;
// An unmeasured plan is short, so the route never asks the listener to hold its connection open.
const inCheckout = (root: string): GardenerRouteContext => ({ root, startup, signal, holdOpen: () => {} });
const committed = inCheckout(REPOSITORY_ROOT);
const refused = (code: string) => ({ version: GARDENER_SCHEMA_VERSION, status: "refused", code });
const configRefused = (file: string, rule: string) => ({ ...refused("CONFIG_REFUSED"), declaration: { file, rule } });

describe("a command over the committed declarations", () => {
  test("is answered with the plan the pure planner makes for them, and whether history may follow", async () => {
    const declarations = await readGardenerDeclarations(COMMITTED_CONFIG);

    for (const dispatch of [SCHEDULED, PROOF]) {
      const reply = PlanGardenerShardsResultSchema.parse(await planGardenerShardsRoute.answer({ dispatch }, committed));

      expect(reply).toEqual({ version: GARDENER_SCHEMA_VERSION, status: "planned", ...planGardenerShards(declarations, dispatch) });
    }
  });

  test("a telemetry proof narrows the matrix to its two compaction tasks and allows no history", async () => {
    const reply = PlanGardenerShardsResultSchema.parse(await planGardenerShardsRoute.answer({ dispatch: PROOF }, committed));

    expect(reply.history_allowed).toBe(false);
    expect(reply.plan.shards.flatMap(shard => shard.task_names).sort()).toEqual(["compact-host-fingerprint", "compact-task-performance"]);
  });
});

describe("the plan's connection", () => {
  test("is held open before a measured plan does anything, so a slow machine listener cannot lose the reply", async () => {
    const held = new Error("held open");
    const measured = buildPlanStartup({ control: { run_id: "2026-12-21-17" } });

    const answer = planGardenerShardsRoute.answer(
      { dispatch: SCHEDULED }, { root: await makeCheckoutRoot(), startup: measured, signal, holdOpen: () => { throw held; } });

    await expect(answer).rejects.toBe(held);
  });

  test("is left under the listener's timeout by an unmeasured plan", async () => {
    let held = 0;

    await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, { ...committed, holdOpen: () => { held += 1; } });

    expect(held).toBe(0);
  });
});

describe("a command the route refuses", () => {
  test.each([
    ["a dispatch that is not there", {}],
    ["a body that is not an object", "plan"],
    ["a key the contract does not declare", { dispatch: SCHEDULED, shard: 0 }],
    ["a flag that is not a boolean", { dispatch: { ...SCHEDULED, force: "false" } }],
    ["an event name outside the runner's grammar", { dispatch: { ...SCHEDULED, event: "../etc" } }],
  ])("%s is INPUT", async (_name, body) => {
    expect(await planGardenerShardsRoute.answer(body, committed)).toEqual(refused("INPUT"));
  });

  test("a telemetry proof forced beside a force is INPUT, and is judged before any declaration is read", async () => {
    const root = await makeCheckoutRoot();

    expect(await planGardenerShardsRoute.answer({ dispatch: FORCED_PROOF }, inCheckout(root))).toEqual(refused("INPUT"));
  });

  test("a declaration that breaks its contract is CONFIG_REFUSED, naming its file and the closed rule and no word of what it said", async () => {
    const root = await makeCheckoutRoot();
    const config = join(root, "config");
    await writeGarden(config, 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention") });
    await writeCommittedFile(config, "gardener/seen.json", JSON.stringify({ ...buildDeclaration("retention"), kind: MARKER }));

    const reply = await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, inCheckout(root));

    expect(reply).toEqual(configRefused("config/gardener/seen.json", "invalid_union@kind"));
    expect(GardenerRefusalSchema.safeParse(reply).success).toBe(true);
    expect(JSON.stringify(reply)).not.toContain(MARKER);
  });

  test("a config that breaks its own rule is CONFIG_REFUSED, naming the config file", async () => {
    const root = await makeCheckoutRoot();
    await writeCommittedFile(join(root, "config"), "gardener/config/idhazh_gardener.json", JSON.stringify(buildConfigFile(2, ["seen", "seen"])));

    const reply = await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, inCheckout(root));

    expect(reply).toEqual(configRefused("config/gardener/config/idhazh_gardener.json", "custom@task_names"));
  });

  test("a checkout with no config is CONFIG_REFUSED, naming the config file as missing", async () => {
    const reply = await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, inCheckout(await makeCheckoutRoot()));

    expect(reply).toEqual(configRefused("config/gardener/config/idhazh_gardener.json", "missing"));
  });
});
