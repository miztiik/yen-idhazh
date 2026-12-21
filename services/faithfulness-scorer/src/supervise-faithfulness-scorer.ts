/** How does a caller supervise an owned faithfulness scorer with verified health and evidence? */
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema, ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import {
  AssetReceipt,
  EVALUATE_VERSION,
  GROUP,
  LEASE_HEADER,
  readIdentity,
  scorerFailure,
  Startup,
  VERSION,
} from "./declare-faithfulness-api";
import {
  FAITHFULNESS_HEALTH_PATH,
  FaithfulnessEvaluatorBindingSchema,
  FaithfulnessHealthSchema,
} from "./declare-faithfulness-evaluation";
import type { FaithfulnessEvaluatorBinding } from "./declare-faithfulness-evaluation";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  loadFaithfulnessSettings,
} from "./load-faithfulness-settings";
import { resolveFaithfulnessModelIdentity } from "./resolve-faithfulness-model";
import { decodeFaithfulnessDiagnostic } from "./write-faithfulness-event";

const DEFAULT_ASSETS_PATH = "backend/var/faithfulness-scorer/verified-assets.json";

export async function superviseFaithfulnessScorer<T>(input: {
  root: string;
  directory: string;
  run?: ServerRun;
  settingsPath?: string;
  assetsPath?: string;
  signal?: AbortSignal;
  request: (binding: FaithfulnessEvaluatorBinding, signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const failure = scorerFailure();
  const settingsPath = input.settingsPath ?? DEFAULT_FAITHFULNESS_SETTINGS_PATH;
  const assetsPath = input.assetsPath ?? DEFAULT_ASSETS_PATH;
  const [server, settings, rawAssets] = await Promise.all([
    loadHonoSettings(input.root, GROUP),
    loadFaithfulnessSettings(input.root, settingsPath),
    Bun.file(join(input.root, assetsPath)).json(),
  ]);
  const assets = AssetReceipt.parse(rawAssets);
  const modelIdentity = resolveFaithfulnessModelIdentity(settings, assets);
  const run = input.run ?? ServerRunSchema.parse({
    run_id: process.env.GITHUB_RUN_ID ?? "local",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
    started_at: new Date().toISOString(),
    context: createRootContext(),
  });
  const startup = Startup.parse({
    version: VERSION,
    group: GROUP,
    nonce: randomUUID(),
    lease: randomBytes(32).toString("hex"),
    server,
    directory: input.directory,
    ...(input.settingsPath === undefined ? {} : { settings_path: settingsPath }),
    assets,
    run,
  });

  return superviseApiTask({
    root: input.root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    serverEntry: fileURLToPath(new URL("./serve-faithfulness-api.ts", import.meta.url)),
    supervision: server.supervision,
    maxControlBytes: assets.execution.max_request_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: decodeFaithfulnessDiagnostic,
    signal: input.signal,
    awaitRequestSettlement: true,
    async ready(message, pid, signal) {
      const ready = await readApiReadiness({
        message,
        signal,
        server,
        kind: "TYPESCRIPT_API",
        failure,
        expected: readIdentity(startup, pid),
        context: run.context,
      });
      const response = await fetch(new URL(FAITHFULNESS_HEALTH_PATH, ready.origin), {
        signal,
        redirect: "error",
        headers: {
          ...writeTraceContext(run.context),
          [LEASE_HEADER]: startup.lease,
        },
      });
      const health = FaithfulnessHealthSchema.parse(
        await readOwnedResponse(response, assets.execution.max_request_bytes),
      );
      if (
        response.status !== 200
        || response.headers.get("cache-control") !== "no-store"
        || health.status !== "ready"
        || health.pid !== pid
        || health.service_instance_id !== startup.nonce
        || !isDeepStrictEqual(health.model, modelIdentity)
      ) {
        throw failure.create("FAITHFULNESS_READY_IDENTITY", "Faithfulness health identity mismatch");
      }
      return ready;
    },
    request: (origin, signal, ready) => input.request(
      FaithfulnessEvaluatorBindingSchema.parse({
        version: EVALUATE_VERSION,
        origin,
        service_instance_id: startup.nonce,
        pid: ready.pid,
        lease: startup.lease,
        model: modelIdentity,
        request_timeout_ms: assets.execution.request_timeout_ms,
        max_request_bytes: assets.execution.max_request_bytes,
      }),
      signal,
    ),
  });
}
