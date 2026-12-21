/** Does the plan route answer a command with the plan the committed declarations make, and refuse what it must by the right code? */
import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { GARDENER_SCHEMA_VERSION } from "../src/declare-gardener-protocol";
import type { GardenerRouteContext } from "../src/declare-gardener-route";
import { planGardenerShardsRoute } from "../src/answer-plan-gardener-shards";
import { PlanGardenerShardsResultSchema } from "../src/declare-plan-gardener-shards";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { buildDeclaration, writeCommittedFile, writeGarden } from "./build-gardener-config";
import { buildPlanStartup, COMMITTED_CONFIG, makeCheckoutRoot, removeCheckoutRoots, REPOSITORY_ROOT } from "./build-gardener-service";

afterAll(removeCheckoutRoots);

const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false };
const PROOF = { event: "workflow_dispatch", telemetry_proof: true, force: false };
const FORCED_PROOF = { ...PROOF, force: true };
const startup = buildPlanStartup();
const committed: GardenerRouteContext = { root: REPOSITORY_ROOT, startup };
const refused = (code: string) => ({ version: GARDENER_SCHEMA_VERSION, status: "refused", code });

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

    expect(await planGardenerShardsRoute.answer({ dispatch: FORCED_PROOF }, { root, startup })).toEqual(refused("INPUT"));
  });

  test("a declaration that breaks its contract is CONFIG_REFUSED, carrying the code and nothing else", async () => {
    const root = await makeCheckoutRoot();
    const config = join(root, "config");
    await writeGarden(config, 2, { traces: buildDeclaration("retention"), seen: buildDeclaration("retention") });
    await writeCommittedFile(config, "gardener/seen.json", JSON.stringify({ ...buildDeclaration("retention"), kind: "pruning" }));

    const reply = await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, { root, startup });

    expect(reply).toEqual(refused("CONFIG_REFUSED"));
  });

  test("a checkout with no config is CONFIG_REFUSED", async () => {
    expect(await planGardenerShardsRoute.answer({ dispatch: SCHEDULED }, { root: await makeCheckoutRoot(), startup })).toEqual(refused("CONFIG_REFUSED"));
  });
});
