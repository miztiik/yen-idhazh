/** Record what the planner and worker did with this run's picked planted canaries, and deliver those rows with the job's telemetry. */
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { z } from "zod";
import { SlugSchema, writeTraceContext } from "@idhazh/common-contracts";
import { LlamaRuntimeReleaseSchema, ModelObservationSchema } from "@idhazh/common-contracts/schemas/llama-serving";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { runMachineTelemetry } from "@idhazh/host-probes/machine-telemetry";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { PERSIST_CANARY_RESULTS_PATH } from "../src/api-paths";
import { CanaryResultsScopeSchema, PLANTED_CANARIES_TASK } from "../src/declare-canary-results-scope";
import type { CanaryResultsScope } from "../src/declare-canary-results-scope";
import { PersistCanaryResultsRequestSchema, PersistCanaryResultsResponseSchema } from "../src/declare-canary-routes";
import { readWrittenCanaryReceipts } from "../src/match-canary-result-receipts";
import { toCheckoutRelativePosix } from "../src/resolve-checkout-relative-path";
import { loadGuardrailsDeliveryRegistrations } from "../src/verify-guardrails-outputs";
import type { GuardrailsExecutionIdentity } from "../src/verify-guardrails-outputs";
import { callGuardrailsListener } from "./call-guardrails-listener";
import { deliverGuardrailsFiles } from "./deliver-guardrails-files";
import { readCanaryRouteAnswer } from "./read-canary-route-answer";
import { readGuardrailsExecution, readGuardrailsRun } from "./read-guardrails-run";

// The planner entry script writes everything it leaves under $RUNNER_TEMP/<this name>; its ledger files are under state/.
const PLANNER_DIRECTORY = "feed-ingest-plan";
// Scratch under the gitignored backend/var: the listener's evidence, and the tree the results are written to first.
const PERSIST_DIRECTORY = "backend/var/model-guardrails-planted-persist";
const SCRATCH_STATE = "state";

type Environment = Readonly<Record<string, string | undefined>>;

const ScopeEnvironmentSchema = z.object({
  RUNNER_TEMP: z.string().min(1),
  WORKER_ITEMS_ROOT: PrivatePathSchema,
  WORKER_CAPTURES_ROOT: PrivatePathSchema,
});

/** Where the route reads what the planner and worker left. No root has to exist: a crashed stage leaves none. */
export function readPlantedResultsScope(
  root: string, env: Environment, execution: GuardrailsExecutionIdentity,
): CanaryResultsScope {
  const { RUNNER_TEMP, WORKER_ITEMS_ROOT, WORKER_CAPTURES_ROOT } = ScopeEnvironmentSchema.parse(env);
  return CanaryResultsScopeSchema.parse({
    attempt: execution.attempt,
    git_sha: execution.git_sha,
    pipeline_name: execution.pipeline_name,
    task_name: execution.task_name,
    planner_root: toCheckoutRelativePosix(root, join(RUNNER_TEMP, PLANNER_DIRECTORY)),
    worker_items_root: WORKER_ITEMS_ROOT,
    worker_captures_root: WORKER_CAPTURES_ROOT,
  });
}

/** The ids the pick step published, as the same JSON array. */
export function readPickedCanaryIds(text: string | undefined): string[] {
  return z.array(SlugSchema).parse(JSON.parse(text ?? "null"));
}

/**
 * Reads `CANARY_IDS` (the pick step's `canary_ids`), `RUNNER_TEMP`, `WORKER_ITEMS_ROOT` and `WORKER_CAPTURES_ROOT`
 * (checkout-relative directories), plus Plan's model observation and runtime release. Commits only when
 * `COMMIT_CANARIES` is `true`.
 */
export async function persistPlantedCanaries(input: { root: string; env: Environment; signal: AbortSignal }) {
  const { root, env } = input;
  const identity = readGuardrailsRun(env);
  const { date, runId, run } = identity;
  const execution = readGuardrailsExecution(env, identity, { taskName: PLANTED_CANARIES_TASK, defaultPipeline: "digest" });
  const request = PersistCanaryResultsRequestSchema.parse({ run_id: runId, canary_ids: readPickedCanaryIds(env.CANARY_IDS) });
  const scope = readPlantedResultsScope(root, env, execution);
  const plantedModel = {
    observation: ModelObservationSchema.parse(JSON.parse(env.LLAMA_MODEL_OBSERVATION ?? "null")),
    release: LlamaRuntimeReleaseSchema.parse(JSON.parse(env.LLAMA_CPP_RELEASE ?? "null")),
  };

  const directory = join(root, PERSIST_DIRECTORY);
  const scratchState = join(directory, SCRATCH_STATE);
  await rm(scratchState, { recursive: true, force: true });
  await mkdir(scratchState, { recursive: true });
  const registration = (await loadGuardrailsDeliveryRegistrations(join(root, "config")))["canary-runs"];

  const telemetry = await runMachineTelemetry({
    root,
    directory,
    stateRoot: scratchState,
    date,
    run,
    execution,
    signal: input.signal,
    executeTask: async taskSignal => {
      const response = await callGuardrailsListener({
        root,
        directory,
        stateRoot: scratchState,
        run,
        signal: taskSignal,
        canaryResults: scope,
        plantedModel,
        request: async (origin, requestSignal, failure) => {
          const reply = await fetch(new URL(PERSIST_CANARY_RESULTS_PATH, origin), {
            method: "POST",
            headers: { "Content-Type": "application/json", ...writeTraceContext(run.context) },
            body: JSON.stringify(request),
            redirect: "error",
            signal: requestSignal,
          });
          return readCanaryRouteAnswer({
            reply, schema: PersistCanaryResultsResponseSchema, failure, code: "GUARDRAILS_PERSIST_CANARY_RESULTS_FAILED",
          });
        },
      });
      const receipts = response.status === "written"
        ? await readWrittenCanaryReceipts({ stateRoot: scratchState, registration, date, files: response.files })
        : [];
      return { response, receipts };
    },
  });

  const written = telemetry.result;
  const { delivery, targets } = await deliverGuardrailsFiles({
    root,
    directory,
    stateRoot: scratchState,
    date,
    mode: "run",
    execution,
    run,
    files: [...(written?.receipts ?? []), ...telemetry.machineFiles],
    hostUnitId: telemetry.hostUnitId,
    taskError: telemetry.taskError,
    commit: env.COMMIT_CANARIES === "true",
    message: written?.receipts.length
      ? `model-guardrails: planted canary runs ${date}`
      : `model-guardrails: planted canary telemetry ${date}`,
  });

  const status = written?.response.status ?? "error";
  const outcomes = written?.response.outcomes ?? null;
  process.stdout.write(`${recordEventLine({
    event: "model_guardrails_canaries_persisted",
    status,
    run_id: runId,
    outcomes,
    fingerprint_status: telemetry.fingerprintStatus,
    files: targets,
    delivery,
  })}\n`);
  return { status, outcomes, targets, delivery };
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort(new DOMException("Cancelled", "AbortError"));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    await persistPlantedCanaries({ root: resolve(process.cwd()), env: process.env, signal: cancellation.signal });
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
