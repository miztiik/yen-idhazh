/** Start one guardrails listener under the supervisor, make one request to it, and stop it again. */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { GET_MODEL_GUARDRAILS_HEALTH_PATH } from "../src/api-paths";
import type { CanarySummaryScope } from "../src/declare-canary-exchange";
import type { CanaryResultsScope } from "../src/declare-canary-results-scope";
import { toCheckoutRelativePosix } from "../src/resolve-checkout-relative-path";
import { guardrailsFailurePolicy, GuardrailsStartupSchema, type GuardrailsStartup } from "./serve-guardrails-api";

const EvidenceSchema = createServerEvidenceSchema(z.never());
// The child's readiness packet is a few hundred bytes; the supervisor refuses a larger first line.
const MAX_CONTROL_BYTES = 65_536;
const SERVER_ENTRY = fileURLToPath(new URL("./serve-guardrails-api.ts", import.meta.url));

/**
 * Paths are absolute or checkout-relative on the way in and checkout-relative in the child's startup.
 * `request` runs once the listener is healthy; its failure codes come from the policy it is handed.
 */
export async function callGuardrailsListener<Result, NativeData = never>(input: {
  root: string;
  directory: string;
  stateRoot: string;
  run: ServerRun;
  signal: AbortSignal;
  readStateRoots?: readonly string[];
  summaryScope?: CanarySummaryScope;
  canaryResults?: CanaryResultsScope;
  live?: Extract<GuardrailsStartup, { config_root: string }>["live"];
  plantedModel?: Extract<GuardrailsStartup, { config_root: string }>["planted_model"];
  decodeDiagnostic?: (raw: unknown) => ApiDiagnostic<never, NativeData>;
  request: (origin: string, signal: AbortSignal, failure: Pick<HttpChildFailurePolicy, "create">) => Promise<Result>;
}): Promise<Result> {
  const { root, run } = input;
  const server = await loadHonoSettings(root, "guardrails");
  const failure = guardrailsFailurePolicy();
  const nonce = randomUUID();
  const startup = GuardrailsStartupSchema.parse({
    group: "guardrails",
    nonce,
    server,
    directory: toCheckoutRelativePosix(root, input.directory),
    run,
    config_root: "config",
    state_root: toCheckoutRelativePosix(root, input.stateRoot),
    ...(input.readStateRoots === undefined ? {} : { read_state_roots: input.readStateRoots }),
    ...(input.summaryScope === undefined ? {} : { summary_scope: input.summaryScope }),
    ...(input.canaryResults === undefined ? {} : { canary_results: input.canaryResults }),
    ...(input.live === undefined ? {} : { live: input.live }),
    ...(input.plantedModel === undefined ? {} : { planted_model: input.plantedModel }),
  });
  return superviseApiTask({
    root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    serverEntry: SERVER_ENTRY,
    supervision: server.supervision,
    maxControlBytes: MAX_CONTROL_BYTES,
    evidenceSchema: EvidenceSchema,
    decodeDiagnostic: input.decodeDiagnostic ?? (() => ({ kind: "ignored" as const })),
    signal: input.signal,
    ready: async (message, pid, readySignal) => {
      const expected = ApiReadySchema.parse({
        event: "typescript_api_ready",
        nonce,
        pid,
        port: server.port,
        group: "guardrails",
        modules: enabledModules("guardrails"),
        enabled: true,
      });
      const readiness = await readApiReadiness({
        message,
        signal: readySignal,
        kind: "TYPESCRIPT_API",
        failure,
        expected,
        server,
        context: run.context,
      });
      const health = await fetch(new URL(GET_MODEL_GUARDRAILS_HEALTH_PATH, readiness.origin), {
        signal: readySignal,
        headers: writeTraceContext(run.context),
        redirect: "error",
      });
      if (health.status !== 200) {
        throw failure.create("GUARDRAILS_HEALTH_FAILED", "Model guardrails health check failed");
      }
      return readiness;
    },
    request: (origin, requestSignal) => input.request(origin, requestSignal, failure),
  });
}
