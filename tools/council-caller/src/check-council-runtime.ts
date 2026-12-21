/** Verify the cold Council CLI and owned child entrypoints without opening a model or writer. */
import { join, resolve } from "node:path";
import { loadSelectedTenants } from "./prepare-council-work";
import { readCouncilRoster } from "./read-council-roster";
import { selectCouncilWork } from "./select-council-work";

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
  if (names.length > 0) {
    const { selection, failures } = await selectCouncilWork({
      root, configRoot, roster, mode: "manual", requestedDate: roster.first_night,
      requestedJudges: JSON.stringify(names), signal: new AbortController().signal,
      invocation: { run_id: `${roster.first_night}-1`, attempt: 1, git_sha: "0".repeat(40) },
    });
    if (failures.length > 0) throw new Error("A registered Council judge cannot select work");
    await loadSelectedTenants(root, configRoot, selection);
  }
}

if (import.meta.main) {
  await checkCouncilRuntime();
  process.stdout.write("Council runtime ready\n");
}
