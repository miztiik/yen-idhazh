/** The committed draw limit and planning bound leave room for every date one night may draw. */
import { expect, test } from "bun:test";
import { join, resolve } from "node:path";
import { readClusterDrawPlan, requireClusterPlanningFit } from "@idhazh/content-similarity-judge/preparation";
import { readCouncilPlanningTimeout } from "../src/read-council-job-inputs";
import { readCouncilRoster } from "../src/read-council-roster";

const root = resolve(import.meta.dir, "../../..");
const configRoot = join(root, "config");

test("the committed planning bound fits the most dates one night can draw", async () => {
  const [plan, minutes, roster] = await Promise.all([
    readClusterDrawPlan(root, configRoot), readCouncilPlanningTimeout(configRoot), readCouncilRoster(configRoot),
  ]);
  // A scheduled night draws its anchor date plus up to repair_dates_a_night older ones.
  expect(() => requireClusterPlanningFit(plan, roster.repair_dates_a_night + 1, minutes)).not.toThrow();
});
