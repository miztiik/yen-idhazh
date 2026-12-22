/** What do the TypeScript planner's four step-output lines and one-line payload say for each case the Python parity test hands it, and which file does a refused config name? */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { chooseDispatchedTasks } from "../src/choose-dispatched-tasks";
import { GardenerDeclarationRefusal, GardenerDispatchRefusal } from "../src/declare-gardener-refusals";
import { formatGardenerPlanOutputs, formatGardenerPlanPayload } from "../src/format-gardener-plan-outputs";
import { planGardenerShards } from "../src/plan-gardener-shards";
import { readGardenerDeclarations } from "../src/read-gardener-declarations";
import { readGardenerDispatch } from "../src/read-gardener-dispatch";

// Run by backend/tests/gardener/test_plan_typescript_parity.py, and deleted with it when the Python planner is.
const CasesSchema = z.array(z.strictObject({
  name: z.string(),
  config_root: z.string(),
  event_name: z.string().nullable(),
  event_path: z.string().nullable(),
}));

async function readEventText(path: string | null): Promise<string | undefined> {
  if (path === null) return undefined;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
  } catch {
    return undefined;
  }
}

const cases = CasesSchema.parse(JSON.parse(await Bun.stdin.text()));
const results = [];
for (const { name, config_root, event_name, event_path } of cases) {
  try {
    // The dispatch is judged before any declaration is read, as the Python planner's main() does.
    const dispatch = readGardenerDispatch(event_name ?? undefined, await readEventText(event_path));
    chooseDispatchedTasks(dispatch);
    const { plan, history_allowed } = planGardenerShards(await readGardenerDeclarations(config_root), dispatch);
    results.push({
      name, refusal: null, file: null, outputs: formatGardenerPlanOutputs(plan, history_allowed), payload: formatGardenerPlanPayload(plan),
    });
  } catch (error) {
    // A refused config names the committed file it broke, which the Python planner's refusal text starts with.
    if (error instanceof GardenerDispatchRefusal) results.push({ name, refusal: "dispatch", file: null, outputs: [], payload: "" });
    else if (error instanceof GardenerDeclarationRefusal) results.push({ name, refusal: "declaration", file: error.file, outputs: [], payload: "" });
    else throw error;
  }
}
process.stdout.write(JSON.stringify(results));
