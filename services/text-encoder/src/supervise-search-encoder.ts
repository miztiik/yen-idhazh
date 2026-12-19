/** Start the owned search encoder, verify exactly that process, and hand one caller the binding that reaches it. */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import type { HonoServerSettings } from "@idhazh/serve-pipeline-apis/settings";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import { SearchEventSchema } from "./create-search-event";
import type { SearchEvent } from "./create-search-event";
import { createSearchBinding } from "./create-search-binding";
import {
  SEARCH_DIMENSIONS, SEARCH_GROUP, SEARCH_HEALTH_PATH, SEARCH_LEASE_HEADER, SEARCH_NORMALIZATION, SEARCH_POOLING,
  SEARCH_VERSION, SearchHealthSchema,
} from "./declare-search-contracts";
import type { SearchBinding, SearchIdentity } from "./declare-search-contracts";
import { loadSearchConfig } from "./load-search-config";
import type { SearchConfig } from "./load-search-config";
import {
  readSearchApiIdentity, searchFailurePolicy, SearchStartupSchema, SearchTaskError, StartupFailureSchema,
} from "./read-search-startup";
export { SearchTaskError } from "./read-search-startup";
export { SearchAssetError } from "./verify-search-assets";

// Where this run's server evidence and log are written: a location under the ignored scratch root, not a tunable.
const SCRATCH_DIRECTORY = "backend/var/search-encoder";

// Every field the committed files decide. The runtime versions are the process's own to report: they are recorded, never required.
function committedIdentity(config: SearchConfig): Omit<SearchIdentity, "runtime_versions"> {
  return {
    model_id: config.model.id, dimensions: SEARCH_DIMENSIONS, pooling: SEARCH_POOLING,
    normalization: SEARCH_NORMALIZATION, weights_sha256: config.model.weightsSha256,
    graph_optimization_level: config.settings.graph_optimization_level,
  };
}

export type SearchEncodingTiming = {
  operation: OperationMetadata;
  elapsed_ms: number;
  outcome: "success" | "error";
};

function decodeSearchDiagnostic(
  raw: unknown,
  observe?: (timing: SearchEncodingTiming) => void,
): ApiDiagnostic<never, SearchEvent["data"]> {
  const event = SearchEventSchema.safeParse(raw);
  if (!event.success) return { kind: "invalid" };
  const { type, data, traceparent, tracestate } = event.data;
  const operation = readTraceContext({ traceparent, tracestate });
  if (operation !== undefined && type === "search-encoder.request" && "work" in data) {
    observe?.({ operation, elapsed_ms: data.work.elapsed_ms, outcome: data.phase === "completed" ? "success" : "error" });
  }
  return { kind: "native_event", createEvent: () => event.data };
}

export async function superviseSearchEncoder<T>(input: {
  root: string; server: HonoServerSettings; run: ServerRun; signal?: AbortSignal;
  observeEncoding?: (timing: SearchEncodingTiming) => void;
  request: (binding: SearchBinding, signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const { root, server, run } = input;
  // The same verification the process repeats at start; it also yields the cap ceiling the binding carries.
  const config = await loadSearchConfig({ root });
  const lease = randomBytes(config.settings.lease_bytes).toString("hex");
  const startup = SearchStartupSchema.parse({
    version: SEARCH_VERSION, group: SEARCH_GROUP, nonce: randomUUID(), server, run,
    directory: SCRATCH_DIRECTORY, lease,
  });
  const failure = searchFailurePolicy();
  let encoder: SearchIdentity | undefined;
  return superviseApiTask({
    root, startup, kind: "TYPESCRIPT_API", failure,
    serverEntry: fileURLToPath(new URL("./serve-search-encoder-api.ts", import.meta.url)),
    supervision: server.supervision, maxControlBytes: config.settings.max_response_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: raw => decodeSearchDiagnostic(raw, input.observeEncoding),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    // The caller is a child of the wrapper: it must have left before the process that serves it is stopped.
    awaitRequestSettlement: true,
    async ready(message, pid, signal) {
      const refused = StartupFailureSchema.safeParse(message);
      if (refused.success) throw new SearchTaskError(refused.data.code);
      const ready = await readApiReadiness({
        message, signal, server, kind: "TYPESCRIPT_API", failure,
        expected: readSearchApiIdentity(startup, pid), context: run.context,
      });
      const response = await fetch(new URL(SEARCH_HEALTH_PATH, ready.origin), {
        signal, redirect: "error", headers: { ...writeTraceContext(run.context), [SEARCH_LEASE_HEADER]: lease },
      });
      const health = SearchHealthSchema.parse(await readOwnedResponse(response, config.settings.max_response_bytes));
      if (response.status !== 200 || response.headers.get("cache-control") !== "no-store"
        || health.status !== "ready" || health.pid !== pid
        || !isDeepStrictEqual(health.encoder, {
          ...committedIdentity(config), runtime_versions: health.encoder.runtime_versions,
        })) {
        throw new SearchTaskError("SEARCH_READY_IDENTITY");
      }
      encoder = health.encoder;
      return ready;
    },
    request(_origin, signal) {
      if (encoder === undefined) throw new SearchTaskError("SEARCH_READY_IDENTITY");
      return input.request(createSearchBinding({
        lease, settings: config.settings, capacity: config.model.capacity, encoder,
      }), signal);
    },
  });
}
