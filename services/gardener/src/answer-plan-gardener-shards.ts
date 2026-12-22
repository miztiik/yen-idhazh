/** Which plan does one plan command get from the declarations committed under the checkout? */
import { join } from "node:path";
import { chooseDispatchedTasks } from "./choose-dispatched-tasks";
import { createConfigRefusal, createGardenerRefusal, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal, GardenerDispatchRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { PlanGardenerShardsRequestSchema, PlanGardenerShardsResultSchema } from "./declare-plan-gardener-shards";
import { planGardenerShards } from "./plan-gardener-shards";
import { readGardenerDeclarations } from "./read-gardener-declarations";

// Where the committed declarations sit under the checkout: the repository's layout, not a knob.
const CONFIG_FOLDER = "config";

export const planGardenerShardsRoute: GardenerRouteImplementation = {
  request: PlanGardenerShardsRequestSchema,
  result: PlanGardenerShardsResultSchema,
  async answer(body, { root }) {
    const command = PlanGardenerShardsRequestSchema.safeParse(body);
    if (!command.success) return createGardenerRefusal("INPUT");
    const { dispatch } = command.data;
    try {
      // The dispatch is judged before any declaration is read, as the Python planner judges it first.
      chooseDispatchedTasks(dispatch);
      const { plan, history_allowed } = planGardenerShards(await readGardenerDeclarations(join(root, CONFIG_FOLDER)), dispatch);
      return PlanGardenerShardsResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "planned", plan, history_allowed });
    } catch (error) {
      if (error instanceof GardenerDispatchRefusal) return createGardenerRefusal("INPUT");
      // The refusal names the file and the closed rule the reader found, and nothing else it read.
      if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
      throw error;
    }
  },
};
