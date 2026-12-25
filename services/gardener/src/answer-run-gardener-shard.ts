/** Which reply does one shard command get, from the declarations committed under the checkout and the commit the shard runs on? */
import { join } from "node:path";
import { chooseDispatchedTasks } from "./choose-dispatched-tasks";
import { checkShardTimeOrder } from "./check-shard-time-order";
import { createConfigRefusal, createGardenerRefusal } from "./declare-gardener-protocol";
import { GardenerDeclarationRefusal, GardenerDispatchRefusal } from "./declare-gardener-refusals";
import type { GardenerRouteImplementation } from "./declare-gardener-route";
import { GARDENER_LEDGER } from "./declare-gardener-record";
import { MAX_SHARD_TASKS, RunGardenerShardRequestSchema, RunGardenerShardResultSchema } from "./declare-run-gardener-shard";
import { SHARD_LANDING_TASK_KEY } from "./land-shard-commit";
import { planGardenerShards } from "./plan-gardener-shards";
import { GARDENER_CONFIG_FILE, readGardenerDeclarations } from "./read-gardener-declarations";
import { readLandingAuthority } from "./read-landing-authority";
import { readLedgerCatalog } from "./read-ledger-catalog";
import { readLedgerDoor } from "./read-ledger-door";
import { runPlannedShard } from "./run-planned-shard";
import type { ShardProcess } from "./run-planned-shard";

// Where the committed declarations sit under the checkout: the repository's layout, not a knob.
const CONFIG_FOLDER = "config";

/**
 * The shard route, for a process with this environment. The route recomputes the plan from the declarations and
 * dispatch, so a shard number is all that names the tasks it runs: nothing in a command, and no matrix text, chooses
 * code. Everything the end of the shard needs, the registry, the ledger door and the landing authority, is read before
 * the first task runs, so a broken file is refused naming it and nothing has been deleted.
 */
export function createRunGardenerShardRoute(shardProcess: ShardProcess): GardenerRouteImplementation {
  return {
    request: RunGardenerShardRequestSchema,
    result: RunGardenerShardResultSchema,
    // A shard works for minutes, and quietly, so its connection is held open.
    longRunning: true,
    async answer(body, { root, startup, signal, holdOpen }) {
      // Served to the shard role alone, which is the one startup that names the wake's run.
      if (startup.role !== "run-tasks") throw new Error("The shard route is served to the shard role only");
      const command = RunGardenerShardRequestSchema.safeParse(body);
      if (!command.success) return createGardenerRefusal("INPUT");
      const { dispatch } = command.data;
      try {
        // The dispatch is judged before any declaration is read, as the plan route judges it.
        chooseDispatchedTasks(dispatch);
        const configRoot = join(root, CONFIG_FOLDER);
        const declarations = await readGardenerDeclarations(configRoot);
        const catalog = await readLedgerCatalog(configRoot);
        await readLedgerDoor(configRoot, GARDENER_LEDGER);
        const authority = await readLandingAuthority(root, { taskKey: SHARD_LANDING_TASK_KEY, maxPushes: declarations.config.attempts });
        // The tasks' time budget has to end before the owner stops waiting, or the owner would stop a shard that still has time.
        await checkShardTimeOrder(root, declarations.config.max_shard_minutes);
        const planned = planGardenerShards(declarations, dispatch).plan.shards[command.data.shard];
        if (planned === undefined) return createGardenerRefusal("INPUT");
        // A shard the reply cannot describe is turned away before it runs, and the file to change is the config that dealt it.
        if (planned.task_names.length > MAX_SHARD_TASKS) return createConfigRefusal({ file: `${CONFIG_FOLDER}/${GARDENER_CONFIG_FILE}`, rule: "too_small@shards" });
        holdOpen();
        return await runPlannedShard({
          root, startup, declarations, catalog, authority, signal, process: shardProcess,
          facts: { shard: command.data.shard, tasks: planned.task_names, pushTries: declarations.config.attempts, maxDownloadedMb: declarations.config.max_downloaded_mb },
        });
      } catch (error) {
        if (error instanceof GardenerDispatchRefusal) return createGardenerRefusal("INPUT");
        // The refusal names the file and the closed rule the reader found, and nothing else it read.
        if (error instanceof GardenerDeclarationRefusal) return createConfigRefusal({ file: error.file, rule: error.rule });
        throw error;
      }
    },
  };
}

export const runGardenerShardRoute = createRunGardenerShardRoute({ env: process.env });
