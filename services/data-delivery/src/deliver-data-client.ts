/** Supervise the standardized delivery:8789 HTTP child, verify readiness, and confirm Git publication. */
import { randomUUID } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createChildContext, writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { DataDeliveryChildFailure, dataDeliveryFailurePolicy, VerifiedDataDeliveryFailure } from "./capture-delivery-failure";
import { readDataDeliveryDiagnostic } from "./create-delivery-event";
import { GET_DATA_DELIVERY_HEALTH_PATH, PERSIST_DATA_PATH } from "./declare-api-paths";
import {
  assertDeliveryStartupBound,
  DataDeliveryHealthResponseSchema,
  DataDeliveryStartupFailureSchema,
  DataDeliveryStartupSchema,
  isGitDeliveryConfirmed,
  PermittedPathsSchema,
  PersistDataRequestSchema,
} from "./declare-delivery-contracts";
import type { DeliveryFileMapping, GitDeliveryResult, VerifiedDeliveryBatch } from "./declare-delivery-contracts";
import { loadDataDeliveryServiceConfig } from "./load-delivery-service-config";
import { trackVerifiedDeliveryFailure } from "./track-verified-delivery-failure";
import { trackVerifiedDeliveryOutcome } from "./track-verified-delivery-outcome";

const EvidenceSchema = createServerEvidenceSchema(z.never());
const DEFAULT_SERVER_ENTRY = fileURLToPath(new URL("./serve-delivery-api.ts", import.meta.url));

export type DeliverDataOverHttpInput = {
  root: string;
  directory: string;
  sourceRoot: string;
  permittedPaths: readonly string[];
  files: readonly DeliveryFileMapping[];
  verifiedBatch?: VerifiedDeliveryBatch;
  message: string;
  run: ServerRun;
  signal?: AbortSignal;
  serverEntry?: string;
};

function toCheckoutRelativePosix(root: string, target: string): string {
  const resolved = isAbsolute(target) ? resolve(target) : resolve(root, target);
  const rel = relative(resolve(root), resolved).replaceAll("\\", "/");
  return PrivatePathSchema.parse(rel === "" ? "." : rel);
}

export type ObservedGitDelivery = GitDeliveryResult & { pushes?: number; observation_failed?: true };

export async function deliverDataOverHttp(input: DeliverDataOverHttpInput): Promise<ObservedGitDelivery> {
  const root = resolve(input.root);
  const permittedPaths = PermittedPathsSchema.parse(input.permittedPaths);
  const requestBody = PersistDataRequestSchema.parse({
    files: input.files,
    message: input.message,
  });
  const [deliveryServer, serviceConfig] = await Promise.all([
    loadHonoSettings(root, "delivery"),
    loadDataDeliveryServiceConfig(root),
  ]);
  if (requestBody.message.length > serviceConfig.max_message_chars) {
    throw new Error(`Delivery commit message exceeds ${serviceConfig.max_message_chars} characters`);
  }

  const failure = dataDeliveryFailurePolicy();
  const nonce = randomUUID();
  const startup = DataDeliveryStartupSchema.parse({
    group: "delivery",
    nonce,
    server: deliveryServer,
    directory: toCheckoutRelativePosix(root, input.directory),
    source_root: toCheckoutRelativePosix(root, input.sourceRoot),
    run: input.run,
    permitted_paths: permittedPaths,
    ...(input.verifiedBatch === undefined ? {} : { verified_batch: input.verifiedBatch }),
  });
  assertDeliveryStartupBound(startup, serviceConfig.max_control_bytes);
  const requestContext = startup.verified_batch === undefined ? input.run.context : createChildContext(input.run.context);
  const verifiedFailure = startup.verified_batch === undefined ? undefined : trackVerifiedDeliveryFailure(requestContext);
  const verifiedOutcome = startup.verified_batch === undefined ? undefined : trackVerifiedDeliveryOutcome(nonce, requestContext);
  let failedResponseTrace: string | null = null;
  let confirmedResponse: { result: GitDeliveryResult; trace: string | null } | undefined;
  let integrityRefused = false;

  const result = await superviseApiTask({
    root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    serverEntry: input.serverEntry ?? DEFAULT_SERVER_ENTRY,
    supervision: deliveryServer.supervision,
    maxControlBytes: serviceConfig.max_control_bytes,
    evidenceSchema: EvidenceSchema,
    decodeDiagnostic: raw => verifiedOutcome?.readDiagnostic(raw)
      ?? (verifiedFailure?.readDiagnostic ?? readDataDeliveryDiagnostic)(raw),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    ready: async (message, pid, signal) => {
      const failed = DataDeliveryStartupFailureSchema.safeParse(message);
      if (failed.success) {
        throw failure.create(failed.data.code, failed.data.message);
      }
      const expected = ApiReadySchema.parse({
        event: "typescript_api_ready",
        nonce,
        pid,
        port: deliveryServer.port,
        group: "delivery",
        modules: enabledModules("delivery"),
        enabled: true,
      });
      const readiness = await readApiReadiness({
        message,
        signal,
        kind: "TYPESCRIPT_API",
        failure,
        expected,
        server: deliveryServer,
        context: input.run.context,
      });
      const health = await fetch(new URL(GET_DATA_DELIVERY_HEALTH_PATH, readiness.origin), {
        signal,
        headers: writeTraceContext(input.run.context),
        redirect: "error",
      });
      if (health.status !== 200 || health.headers.get("cache-control") !== "no-store") {
        await health.body?.cancel();
        throw failure.create("DATA_DELIVERY_HEALTH_FAILED", "Data delivery health check failed");
      }
      const parsedHealth = DataDeliveryHealthResponseSchema.parse(await health.json());
      if (
        JSON.stringify(parsedHealth.identity) !== JSON.stringify(readiness.identity)
        || JSON.stringify(parsedHealth.permitted_paths) !== JSON.stringify(permittedPaths)
      ) {
        throw failure.create(
          "DATA_DELIVERY_HEALTH_MISMATCH",
          "Data delivery health does not match startup identity and permitted paths",
        );
      }
      return readiness;
    },
    request: async (origin, signal) => {
      const response = await fetch(new URL(PERSIST_DATA_PATH, origin), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...writeTraceContext(requestContext) },
        body: JSON.stringify(requestBody),
        redirect: "error",
        // Push retries can take minutes; rely on supervisor cancellation and config/push-retry.json.
        timeout: false,
        signal,
      } satisfies RequestInit & { timeout: false; signal: AbortSignal });
      if (response.status !== 200 || response.headers.get("cache-control") !== "no-store") {
        await response.body?.cancel();
        if (verifiedFailure !== undefined && response.headers.get("cache-control") === "no-store") {
          integrityRefused = response.status === 409;
          if (response.status === 409 || response.status === 500) failedResponseTrace = response.headers.get("traceparent");
        }
        throw failure.create("DATA_DELIVERY_HTTP_FAILED", `Data delivery API returned HTTP ${response.status}`);
      }
      const rawBody: unknown = await response.json();
      const expectedTargets = requestBody.files.map(file => file.target_path);
      if (!isGitDeliveryConfirmed(rawBody, expectedTargets)) {
        throw failure.create(
          "DATA_DELIVERY_RESULT_UNCONFIRMED",
          "Data delivery response did not confirm exact requested target paths",
        );
      }
      if (verifiedOutcome !== undefined) confirmedResponse = { result: rawBody, trace: response.headers.get("traceparent") };
      return rawBody;
    },
  }).catch((error: unknown) => {
    // A confirmed HTTP response survives a later observation/cleanup failure; the count does not.
    if (confirmedResponse !== undefined) return { ...confirmedResponse.result, observation_failed: true as const };
    // The supervisor drains the owned child's diagnostics before it returns the HTTP failure.
    if (error instanceof DataDeliveryChildFailure && error.code === "DATA_DELIVERY_HTTP_FAILED") {
      const code = integrityRefused ? "DATA_DELIVERY_INTEGRITY_REFUSED" : verifiedFailure?.codeForResponse(failedResponseTrace);
      if (code !== undefined) {
        throw new VerifiedDataDeliveryFailure(code, error, verifiedOutcome?.pushesForFailure(failedResponseTrace, code));
      }
    }
    throw error;
  });
  const pushes = confirmedResponse === undefined || "observation_failed" in result ? undefined
    : verifiedOutcome?.pushesForResult(confirmedResponse.trace, result);
  return pushes === undefined ? result : { ...result, pushes };
}
