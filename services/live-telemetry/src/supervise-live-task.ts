/** Own one live telemetry API child for one command, with private readiness and native health. */
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { captureLiveFailure, LiveTaskError } from "./capture-live-failure";
import { GET_LIVE_HEALTH_PATH } from "./declare-api-paths";
import { LiveHealthSchema } from "./declare-live-contracts";
import type { LiveConfig } from "./load-live-config";
import { readLiveDiagnostic } from "./read-live-diagnostic";
import { LiveApiStartupSchema, LiveStartupFailureSchema, readLiveApiIdentity } from "./read-live-startup";
import type { LiveApiStartup } from "./read-live-startup";

export async function superviseLiveTask<T>(input: {
  root: string;
  startup: LiveApiStartup;
  config: LiveConfig;
  signal?: AbortSignal;
  request: (origin: string, signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const startup = LiveApiStartupSchema.parse(input.startup);
  const failure = captureLiveFailure();
  return superviseApiTask({
    root: input.root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    serverEntry: fileURLToPath(new URL("./serve-live-telemetry.ts", import.meta.url)),
    supervision: startup.server.supervision,
    maxControlBytes: input.config.max_request_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: readLiveDiagnostic,
    ready: async (message, pid, signal) => {
      const failed = LiveStartupFailureSchema.safeParse(message);
      if (failed.success) throw new LiveTaskError(failed.data.code, failed.data.message);
      const readiness = await readApiReadiness({
        message, signal, kind: "TYPESCRIPT_API", failure,
        expected: readLiveApiIdentity(startup, pid), server: startup.server, context: startup.run.context,
      });
      const response = await fetch(new URL(GET_LIVE_HEALTH_PATH, readiness.origin), {
        signal, headers: writeTraceContext(startup.run.context), redirect: "error",
      });
      const health = LiveHealthSchema.parse(await readOwnedResponse(response, input.config.max_response_bytes));
      if (response.status !== 200 || health.limits.max_request_bytes !== input.config.max_request_bytes) {
        throw new LiveTaskError("TYPESCRIPT_API_READY_IDENTITY", "Live telemetry health did not match its committed bounds");
      }
      return readiness;
    },
    request: (origin, signal) => input.request(origin, signal),
  });
}
