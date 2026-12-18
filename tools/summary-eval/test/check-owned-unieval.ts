/** Verify the production caller scores through the real owned Python UniEval API. */
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { loadUnievalCallerSettings, UnievalRequestSchema } from "../src/contracts/unieval-wire.schema";
import { loadWorkflowSettings } from "../src/contracts/workflow-settings.schema";
import {
  resolveDefaultUnievalCommand, withSupervisedUnievalScorer,
} from "../src/supervise-unieval-api";
import type { UnievalCommandSpec } from "../src/supervise-unieval-api";

const root = process.cwd();
const settings = loadWorkflowSettings(root);
const request = UnievalRequestSchema.parse({
  source_text: "The town library opened a reading room with twelve desks.",
  summary_text: "The library opened a twelve-desk reading room.",
  evaluate_relevance: false,
  request_id: randomUUID(),
  correlation_id: randomUUID(),
});
const run = {
  run_id: process.env.GITHUB_RUN_ID ?? "native-unieval-check",
  attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
  started_at: new Date().toISOString(),
  git_sha: process.env.GITHUB_SHA ?? "0".repeat(40),
};
const logDirectoryRelative = `${settings.output_directory}/native-unieval-check`;
const unievalSettings = loadUnievalCallerSettings(root);

async function check(commandOverride?: UnievalCommandSpec) {
  let completed = false;
  const { outcome, errors } = await withSupervisedUnievalScorer({
    root, run, logDirectoryRelative, unievalSettings, commandOverride, workflowSettings: settings,
    phaseOperation: createRootContext(),
    async evaluate(score) {
      const { status, result } = await score(request);
      completed = status === 200 && result.status === "complete"
        && result.scores.fluency !== null
        && result.scores.coherence !== null
        && result.scores.consistency !== null
        && result.scores.relevance === null
        && result.relevance_skip_reason === "disabled";
    },
  });
  return { completed, outcome, errors };
}

const evidence = await check();
const { completed } = evidence;
console.log(JSON.stringify(evidence));
if (!completed || evidence.errors.length > 0 || evidence.outcome.shutdown !== "stopped") {
  process.exitCode = 1;
  if (evidence.errors.some(error => error.source_code === "MODEL_LOAD_FAILED")) {
    const scratch = mkdtempSync(join(tmpdir(), "unieval-startup-trace-"));
    try {
      const trace = join(scratch, "startup.jsonl");
      copyFileSync(fileURLToPath(new URL("./unieval-startup-trace.py", import.meta.url)), join(scratch, "sitecustomize.py"));
      await check({
        ...resolveDefaultUnievalCommand(root, logDirectoryRelative, run),
        env: {
          PYTHONPATH: [scratch, process.env.PYTHONPATH].filter(Boolean).join(delimiter),
          IDHAZH_UNIEVAL_DIAGNOSTICS: trace,
        },
      });
      const file = Bun.file(trace);
      if (await file.exists() && file.size <= settings.control_max_bytes) {
        console.error((await file.text()).trim());
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
}
