/** Does one run report every refusal, and every committed config file no check reads? */
import { expect, test } from "bun:test";
import { unlistedConfigFiles } from "../src/find-unlisted-config-files";
import { listConfigFiles, runConfigChecks } from "../src/list-config-checks";
import { openConfigTree } from "../src/read-config-tree";
import { ROOT } from "./refuse-edited-config";

test("every check runs, so one run shows each refused file", async () => {
  const refusals = await runConfigChecks(openConfigTree(ROOT, {
    "canary.json": {}, "prompts/generate-summary.txt": "",
  }));
  expect(refusals.map((refusal) => refusal.split(":", 1)[0])).toEqual(["study and test settings", "prompts"]);
}, 60_000);

test("a changed config file is refused only when no check lists it", async () => {
  const listed = new Set(await listConfigFiles(openConfigTree(ROOT)));
  expect(unlistedConfigFiles([
    "idhazh.json", "gardener/traces.json", "judges/model-guardrails/planted/manifest.json", "gardener/new-task.json",
    "new-service.json",
  ], listed)).toEqual(["gardener/new-task.json", "new-service.json"]);
});
