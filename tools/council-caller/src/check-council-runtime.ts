/** Verify the cold Council CLI and owned child entrypoints without opening a model or writer. */
import { join, resolve } from "node:path";
import { bindCouncilModel } from "./bind-council-model";
import { loadCouncilTenants } from "./load-council-tenants";
import { readCouncilPlanningTimeout } from "./read-council-job-inputs";
import { readCouncilRoster } from "./read-council-roster";

export async function checkCouncilRuntime() {
  await import("./plan-council-run");
  await import("./run-council-shard");
  await import("./prepare-council-model-assets");
  await import("./run-owned-council-shard");
  await import("./collect-council-results");
  await import("./run-council-machine-task");
  await import("./read-council-job-inputs");
  await import("./write-council-report");
  await import("@idhazh/model-guardrails/preparation");
  await import("@idhazh/content-similarity-judge/preparation");
  await import("../../../services/model-guardrails/scripts/serve-guardrails-api");
  await import("../../../services/content-similarity-judge/scripts/serve-similarity-judge-api");
  await import("../../../services/data-delivery/src/serve-delivery-api");
  const root = resolve(".");
  const configRoot = join(root, "config");
  const roster = await readCouncilRoster(configRoot);
  const names = roster.judge_names.filter(name => roster.declaration(name).lifecycle_status !== "retired");
  const { hosts } = await loadCouncilTenants({ root, configRoot, roster, names });
  const planningMinutes = hosts.some(host => host.checkPlanningFit !== undefined) ? await readCouncilPlanningTimeout(configRoot) : 0;
  for (const host of hosts) {
    try {
      await bindCouncilModel(configRoot, roster.declaration(host.name));
      host.checkPlanningFit?.(1, planningMinutes);
    } catch (error) {
      throw new Error("A registered Council judge cannot select work", { cause: error });
    }
  }
}

if (import.meta.main) {
  await checkCouncilRuntime();
  process.stdout.write("Council runtime ready\n");
}
