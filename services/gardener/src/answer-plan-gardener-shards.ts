/** Which plan does one plan command get from the declarations committed under the checkout, and is the planning measured? */
import { join } from "node:path";
import { chooseDispatchedTasks } from "./choose-dispatched-tasks";
import { createConfigRefusal, createGardenerRefusal, GARDENER_SCHEMA_VERSION } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal, GardenerDispatchRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { PlanGardenerShardsRequestSchema, PlanGardenerShardsResultSchema } from "./declare-plan-gardener-shards";
import { planGardenerShards } from "./plan-gardener-shards";
import { readGardenerDeclarations } from "./read-gardener-declarations";
import { runMeasuredControlTask } from "./run-measured-control-task";

// Where the committed declarations sit under the checkout: the repository's layout, not a knob.
const CONFIG_FOLDER = "config";

export const planGardenerShardsRoute: GardenerRouteImplementation = {
  request: PlanGardenerShardsRequestSchema,
  result: PlanGardenerShardsResultSchema,
  longRunning: true,
  async answer(body, { root, startup, signal, holdOpen }) {
    // Served to the plan role alone, which is the one startup that carries a control run.
    if (startup.role !== "plan") throw new Error("The plan route is served to the plan role only");
    const command = PlanGardenerShardsRequestSchema.safeParse(body);
    if (!command.success) return createGardenerRefusal("INPUT");
    const { dispatch } = command.data;
    // A measured plan also waits for the machine listener, which can outlast the listener's idle timeout and lose the
    // reply while the owner still waits for it.
    if (startup.control !== null) holdOpen();
    // The planning itself, which a refusal ends by throwing: a measured run records that as the task's own error.
    const plan = async () => {
      // The dispatch is judged before any declaration is read, as the Python planner judges it first.
      chooseDispatchedTasks(dispatch);
      return planGardenerShards(await readGardenerDeclarations(join(root, CONFIG_FOLDER)), dispatch);
    };
    try {
      const planned = startup.control === null ? await plan()
        : await runMeasuredControlTask({ root, startup, control: startup.control, job: "plan", operation: "plan", signal, work: plan });
      return PlanGardenerShardsResultSchema.parse({ version: GARDENER_SCHEMA_VERSION, status: "planned", ...planned });
    } catch (error) {
      if (error instanceof GardenerDispatchRefusal) return createGardenerRefusal("INPUT");
      // The refusal names the file and the closed rule the reader found, and nothing else it read.
      if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
      throw error;
    }
  },
};
