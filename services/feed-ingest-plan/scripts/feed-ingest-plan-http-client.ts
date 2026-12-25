/** Call an enabled planner listener and verify its retained output before returning commit paths. */
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { createRootContext, PLANNER_API_PATHS, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata, PlannerFailureOperation } from "@idhazh/common-contracts";
import type { PlanInputs } from "../src/load-plan-inputs";
import type { PlanRequest } from "../src/api/plan-request";
import { PlanResponseSchema } from "../src/api/plan-response.schema";
import { PlannerHealthReplySchema } from "../src/api/planner-health-reply.schema";
import { createExecutionOutputs } from "./feed-ingest-plan-outputs";
import { verifyArticleTextArtifactPaths, verifyPlanningCompletion } from "./feed-ingest-plan-verification";
import { describePlanError } from "../src/api/plan-request";
import { readPlannerResponseError, withPlannerFailure } from "../src/api/plan-failure";
import { retainFailureThroughCleanup } from "../src/api/retain-failure-through-cleanup";
import { retainWorkflowFailure } from "./retain-workflow-failure";

type PlannerReply = { status: number; body: unknown };
export type MeasurePlannerRequest = (
  pid: number, signal: AbortSignal, execute: () => Promise<PlannerReply>,
) => Promise<PlannerReply>;

export async function requestPlannerHttp(
  base: string, inputs: PlanInputs, request: PlanRequest, directory: string, signal?: AbortSignal,
  caller: OperationMetadata = createRootContext(),
  measure?: (execute: () => Promise<PlannerReply>) => Promise<PlannerReply>,
) {
  const healthResponse = await fetch(`${base}${PLANNER_API_PATHS.health}`, { signal: signal ?? null });
  const unavailable = "Planner listener is not enabled and responsive";
  if (healthResponse.status !== 200) throw new Error(unavailable);
  let listenerBody: unknown;
  try { listenerBody = await healthResponse.json(); }
  catch { throw new Error(unavailable); }
  const listener = PlannerHealthReplySchema.safeParse(listenerBody);
  if (!listener.success || !listener.data.planner_enabled) throw new Error(unavailable);
  const post = async (): Promise<PlannerReply> => {
    const response = await fetch(`${base}${PLANNER_API_PATHS.plan}`, {
      method: "POST", headers: { "content-type": "application/json", ...writeTraceContext(caller) },
      body: JSON.stringify(request), timeout: false, signal: signal ?? null,
    });
    return { status: response.status, body: await response.json() };
  };
  const response = await (measure === undefined ? post() : measure(post));
  const { body } = response;
  const parsed = PlanResponseSchema.safeParse(body);
  if (!parsed.success && response.status !== 200) {
    const error = readPlannerResponseError(body, { operation: "plan", limits: inputs.settings.diagnostics.failure });
    throw await retainFailureThroughCleanup(error, { operation: "plan", limits: inputs.settings.diagnostics.failure }, [{
      operation: "record-run", execute: () => writeAtomically(join(directory, "response.json"),
        Buffer.from(JSON.stringify(describePlanError(error)), "utf8")),
    }]);
  }
  const summary = parsed.success ? parsed.data : PlanResponseSchema.parse(body);
  const capture = { operation: "plan" as const, execution: {
    run_id: summary.run_id, attempt: summary.attempt, traceId: summary.traceId, spanId: caller.spanId,
    git_sha: summary.failure?.execution.git_sha ?? null,
  }, limits: inputs.settings.diagnostics.failure };
  const health = summary.health?.status === "summarized" ? summary.health : undefined;
  let textArtifacts: Awaited<ReturnType<typeof verifyArticleTextArtifactPaths>> | undefined;
  const outputs: { operation: PlannerFailureOperation; execute: () => Promise<unknown> }[] = [
    { operation: "record-run", execute: () => writeAtomically(join(directory, "response.json"), Buffer.from(JSON.stringify(summary), "utf8")) },
    { operation: "verify-output", execute: async () => {
      await verifyPlanningCompletion(inputs.outputRoot, summary, inputs.registrations, inputs.root);
      if (request.persist_article_text === true && response.status === 200 && summary.planning_complete && summary.failure === null) {
        textArtifacts = await verifyArticleTextArtifactPaths(inputs.root, inputs.settings.inputs.artifact_root, summary);
      }
    } },
  ];
  if (health !== undefined) outputs.push({
    operation: "write-report", execute: () => writeAtomically(join(directory, "health.json"), Buffer.from(JSON.stringify(health), "utf8")),
  });
  const settled = await Promise.allSettled(outputs.map(async output => {
    try { await output.execute(); }
    catch (error) { throw withPlannerFailure(error, { ...capture, operation: output.operation }); }
  }));
  const failures = settled.flatMap(outcome => outcome.status === "rejected" ? [outcome.reason] : []);
  if (failures.length) {
    const error = withPlannerFailure(failures.length === 1 ? failures[0]
      : new AggregateError(failures, "Planner output retention failed"), capture);
    throw await retainFailureThroughCleanup(error, capture, [{
      operation: "record-run", execute: () => retainWorkflowFailure({ directory, error, capture, response: summary }),
    }]);
  }
  const workflowOutputs: Record<string, string> = { ...createExecutionOutputs(summary, inputs.registrations), ...textArtifacts };
  return { summary, health, outputs: workflowOutputs, http_status: response.status };
}
