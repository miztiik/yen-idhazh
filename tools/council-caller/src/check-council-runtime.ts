/** Verify the cold Council CLI and owned child entrypoints without opening a model or writer. */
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
}

if (import.meta.main) {
  await checkCouncilRuntime();
  process.stdout.write("Council runtime ready\n");
}
