/** Supervise a Top stories API task with private readiness, native health and safe evidence. */
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import type { ApiReady } from "@idhazh/serve-pipeline-apis/startup";
import { GET_TOP_STORIES_HEALTH_PATH } from "./declare-api-paths";
import { TopStoriesHealthResponseSchema } from "./declare-selection-contracts";
import { loadTopStoriesConfig } from "./load-top-stories-config";
import {
  readTopStoriesApiIdentity,
  TopStoriesApiStartupFailureSchema,
  TopStoriesApiStartupSchema,
} from "./read-top-stories-startup";
import type { TopStoriesApiStartup } from "./read-top-stories-startup";
import { captureTopStoriesFailure, TopStoriesApiError } from "./capture-top-stories-failure";
import { TopStoriesServerEvidenceSchema } from "./create-top-stories-server-evidence";
import { readTopStoriesDiagnostic } from "./read-top-stories-diagnostic";

export type TopStoriesTiming = {
  operation: OperationMetadata;
  elapsed_ms: number;
  outcome: "success" | "error";
};

export async function superviseTopStoriesTask<T>(input: {
  root: string;
  startup: TopStoriesApiStartup;
  serverEntry?: string;
  signal?: AbortSignal;
  observeSelection?: (timing: TopStoriesTiming) => void;
  request: (origin: string, signal: AbortSignal, identity: ApiReady) => Promise<T>;
}): Promise<T> {
  const startup = TopStoriesApiStartupSchema.parse(input.startup);
  const configPath = startup.config_path === undefined
    ? join(input.root, "config", "top-stories.json")
    : join(input.root, startup.config_path);
  const config = await loadTopStoriesConfig(configPath);
  const failure = captureTopStoriesFailure();

  return superviseApiTask({
    ...input,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    serverEntry: input.serverEntry ?? fileURLToPath(new URL("./serve-top-stories-api.ts", import.meta.url)),
    supervision: startup.server.supervision,
    maxControlBytes: config.max_request_bytes,
    evidenceSchema: TopStoriesServerEvidenceSchema,
    decodeDiagnostic: raw => readTopStoriesDiagnostic(raw, event => {
      if (event.type === "top_stories_selection_failed" && event.data.status < 500) return;
      const operation = readTraceContext({ traceparent: event.traceparent, tracestate: event.tracestate });
      if (operation === undefined) return;
      input.observeSelection?.({
        operation,
        elapsed_ms: event.data.duration_ms,
        outcome: event.type === "top_stories_selection_completed" ? "success" : "error",
      });
    }),
    ready: async (message, pid, signal) => {
      const failed = TopStoriesApiStartupFailureSchema.safeParse(message);
      if (failed.success) {
        throw new TopStoriesApiError(failed.data.code, failed.data.message);
      }
      const readiness = await readApiReadiness({
        message,
        signal,
        kind: "TYPESCRIPT_API",
        failure,
        expected: readTopStoriesApiIdentity(startup, pid),
        server: startup.server,
        context: startup.run.context,
      });
      const response = await fetch(new URL(GET_TOP_STORIES_HEALTH_PATH, readiness.origin), {
        signal,
        headers: writeTraceContext(startup.run.context),
        redirect: "error",
      });
      const health = TopStoriesHealthResponseSchema.parse(await response.json());
      if (
        response.status !== 200
        || response.headers.get("cache-control") !== "no-store"
        || health.limits.max_request_bytes !== config.max_request_bytes
        || health.limits.max_items !== config.max_items
        || health.limits.max_clusters !== config.max_clusters
      ) {
        throw new TopStoriesApiError(
          "TYPESCRIPT_API_READY_IDENTITY",
          "Top stories native health did not match configured operational limits",
        );
      }
      return readiness;
    },
  });
}
