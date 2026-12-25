/** Ask the guardrails listener which planted canaries this run plants, and write the sources file that makes the planner fetch them. */
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { writeTraceContext } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { GET_CANARIES_PATH } from "../src/api-paths";
import { buildPlantedSourcesFile } from "../src/build-planted-sources-file";
import { GetCanariesResponseSchema } from "../src/declare-canary-routes";
import { callGuardrailsListener } from "./call-guardrails-listener";
import { readCanaryRouteAnswer } from "./read-canary-route-answer";
import { readGuardrailsRun } from "./read-guardrails-run";

// Scratch under the gitignored backend/var, so the sources file and the listener's evidence never reach a commit.
const PICK_DIRECTORY = "backend/var/model-guardrails-planted-pick";
const SOURCES_FILE_NAME = "sources.json";
// The one tree the pick reads: the committed canary-runs ledger says which cases ran inside the lookback.
const STATE_ROOT = "state";

/**
 * Publishes `sources_file` (blank when nothing is picked), `pick_count` and `canary_ids` (a JSON array) as step
 * outputs. Nothing picked means the knob is off or the pool is empty, and the job stops without planning.
 */
export async function pickPlantedCanaries(input: {
  root: string;
  env: Readonly<Record<string, string | undefined>>;
  signal: AbortSignal;
}) {
  const { root, env, signal } = input;
  const { runId, run } = readGuardrailsRun(env);
  const directory = join(root, PICK_DIRECTORY);
  await rm(directory, { recursive: true, force: true });
  await mkdir(directory, { recursive: true });

  const answer = await callGuardrailsListener({
    root,
    directory,
    stateRoot: join(root, STATE_ROOT),
    run,
    signal,
    request: async (origin, requestSignal, failure) => {
      const url = new URL(GET_CANARIES_PATH, origin);
      url.searchParams.set("run_id", runId);
      const reply = await fetch(url, {
        headers: writeTraceContext(run.context), redirect: "error", signal: requestSignal,
      });
      return readCanaryRouteAnswer({
        reply, schema: GetCanariesResponseSchema, failure, code: "GUARDRAILS_GET_CANARIES_FAILED",
      });
    },
  });

  const canaryIds = answer.picks.map(pick => pick.canary_id);
  const sourcesFile = canaryIds.length === 0 ? "" : `${PICK_DIRECTORY}/${SOURCES_FILE_NAME}`;
  if (sourcesFile !== "") {
    await writeFile(join(root, sourcesFile), `${JSON.stringify(buildPlantedSourcesFile(answer.picks))}\n`, "utf8");
  }
  const outputs = {
    sources_file: sourcesFile,
    pick_count: String(canaryIds.length),
    canary_ids: JSON.stringify(canaryIds),
  };
  if (env.GITHUB_OUTPUT) {
    await appendFile(env.GITHUB_OUTPUT, Object.entries(outputs).map(([key, value]) => `${key}=${value}\n`).join(""), "utf8");
  }
  process.stdout.write(`${recordEventLine({
    event: "model_guardrails_canaries_picked",
    run_id: runId,
    ...outputs,
    coverage: answer.coverage,
  })}\n`);
  return { runId, ...outputs, coverage: answer.coverage };
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new DOMException("Cancelled", "AbortError"));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await pickPlantedCanaries({ root: resolve(process.cwd()), env: process.env, signal: cancellation.signal });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
