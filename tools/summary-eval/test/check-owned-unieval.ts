/** Verify the production caller scores through the real owned Python UniEval API. */
import { randomUUID } from "node:crypto";
import { createRootContext } from "@idhazh/common-contracts";
import { loadUnievalCallerSettings, UnievalRequestSchema } from "../src/contracts/unieval-wire.schema";
import { loadWorkflowSettings } from "../src/contracts/workflow-settings.schema";
import { withSupervisedUnievalScorer } from "../src/supervise-unieval-api";

const root = process.cwd();
const settings = loadWorkflowSettings(root);
const request = UnievalRequestSchema.parse({
  source_text: "The town library opened a reading room with twelve desks.",
  summary_text: "The library opened a twelve-desk reading room.",
  evaluate_relevance: false,
  request_id: randomUUID(),
  correlation_id: randomUUID(),
});
let completed = false;
const evidence = await withSupervisedUnievalScorer({
  root,
  run: {
    run_id: process.env.GITHUB_RUN_ID ?? "native-unieval-check",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    started_at: new Date().toISOString(),
    git_sha: process.env.GITHUB_SHA ?? "0".repeat(40),
  },
  logDirectoryRelative: `${settings.output_directory}/native-unieval-check`,
  phaseOperation: createRootContext(),
  unievalSettings: loadUnievalCallerSettings(root),
  workflowSettings: settings,
  async evaluate(run) {
    const { status, result } = await run(request);
    completed = status === 200 && result.status === "complete"
      && result.scores.fluency !== null
      && result.scores.coherence !== null
      && result.scores.consistency !== null
      && result.scores.relevance === null
      && result.relevance_skip_reason === "disabled";
  },
});
console.log(JSON.stringify({ completed, outcome: evidence.outcome, errors: evidence.errors }));
if (!completed || evidence.errors.length > 0 || evidence.outcome.shutdown !== "stopped") {
  process.exitCode = 1;
}
