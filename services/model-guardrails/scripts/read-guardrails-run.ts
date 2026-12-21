/** Which UTC day, run and writer identity does one guardrails workflow step run under? */
import { createRootContext } from "@idhazh/common-contracts";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { GuardrailsExecutionIdentity } from "../src/verify-guardrails-outputs";

type Environment = Readonly<Record<string, string | undefined>>;

/** The accounting day the workflow names, else today in UTC. Steps of one job must see the same value. */
export function readGuardrailsDate(env: Environment, now: Date = new Date()): string {
  return env.CANARY_DATE || env.IDHAZH_MACHINE_ACCOUNTING_DAY || now.toISOString().slice(0, 10);
}

/** The run id has the planner's own form, `<UTC day>-<workflow run number>`. */
export function readGuardrailsRun(env: Environment, now: Date = new Date()) {
  const date = readGuardrailsDate(env, now);
  const runNumber = env.GITHUB_RUN_ID || "1";
  const attempt = Number(env.GITHUB_RUN_ATTEMPT || "1");
  const run: ServerRun = {
    run_id: runNumber,
    attempt,
    started_at: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    context: createRootContext(),
  };
  return { date, runId: `${date}-${runNumber}`, attempt, run };
}

export function readGuardrailsExecution(
  env: Environment,
  identity: Pick<ReturnType<typeof readGuardrailsRun>, "runId" | "attempt">,
  input: { taskName: string; defaultPipeline: string },
): GuardrailsExecutionIdentity {
  return {
    run_id: identity.runId,
    attempt: identity.attempt,
    pipeline_name: env.PIPELINE_NAME || env.IDHAZH_MACHINE_PIPELINE || input.defaultPipeline,
    task_name: input.taskName,
    shard: Number(env.IDHAZH_MACHINE_SHARD || "0"),
    git_sha: env.GITHUB_SHA || "0".repeat(40),
    job: env.GITHUB_JOB?.trim() || null,
  };
}
