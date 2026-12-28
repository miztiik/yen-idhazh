/** Which versioned command samples or profiles host resources? */
import { createChildContext, createRootContext, OperationMetadataSchema, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ProbeConfig } from "../config";
import { sampleHost } from "../probe/sample-host";
import type { ProbeContext } from "../probe/proc-reader";
import type { TaskProfiling } from "../task-profile/task-profiler";
import type { TaskCgroupScope } from "../task-cgroup/task-cgroup-source";
import { CacheProbeController } from "../cache-probe/cache-controller";
import { TaskProfileManager } from "./task-profile-manager";
import { postTaskProfile, probeErrorResponse, registerTaskProcess } from "./task-profile-route";
import { postCacheLatency } from "./cache-latency-route";
import { createProbeCompletionEvent, createProbeFailureEvent } from "./create-probe-event";
import type { ProbeEventOutput } from "./create-probe-event";
import { ITEM_WINDOW_VERSION } from "../task-profile/item-window-schema";

export type ProbeDiagnosticOptions = { writeEvent?: ProbeEventOutput; lifetimeContext?: OperationMetadata };

// The calendar-versioned route is an API protocol identifier.
export const SAMPLE_PATH = "/api/2026-11-05/sample-host";
export const START_TASK_PROFILE_PATH = "/api/2026-11-05/start-task-profile";
export const STOP_TASK_PROFILE_PATH = "/api/2026-11-05/stop-task-profile";
export const REGISTER_TASK_PROCESS_PATH = "/api/2026-12-11/register-task-process";
export const START_ITEM_WINDOW_PATH = `/api/${ITEM_WINDOW_VERSION}/start-item-profile`;
export const STOP_ITEM_WINDOW_PATH = `/api/${ITEM_WINDOW_VERSION}/stop-item-profile`;
export const CACHE_LATENCY_PATH = "/api/2026-11-05/measure-cache-latency";
export function createSampleHandler(
  config: ProbeConfig, context: ProbeContext = {},
  report: TaskProfiling["report"] = profile => { writeEventLine({ event: "task_profile", profile }); },
  diagnostics: ProbeDiagnosticOptions = {},
  taskCgroup?: TaskCgroupScope,
) {
  const lifetime = OperationMetadataSchema.parse(diagnostics.lifetimeContext ?? createRootContext());
  const writeEvent: ProbeEventOutput = diagnostics.writeEvent ?? writeEventLine;
  const cache = new CacheProbeController(config.cache_probe, config.max_proc_bytes, context);
  const profiles = new TaskProfileManager({
    config, context, report, cache, writeEvent, ...(taskCgroup === undefined ? {} : { taskCgroup }),
  });
  const handler = async (request: Request): Promise<Response> => {
    const parent = readTraceContext({
      traceparent: request.headers.get("traceparent") ?? undefined,
      tracestate: request.headers.get("tracestate") ?? undefined,
    });
    const operation = parent === undefined ? createRootContext() : createChildContext(parent);
    const requestDiagnostics = { context: operation, writeEvent };
    try {
      const path = new URL(request.url).pathname;
      const method = path === SAMPLE_PATH ? "GET"
        : [START_TASK_PROFILE_PATH, STOP_TASK_PROFILE_PATH, START_ITEM_WINDOW_PATH, STOP_ITEM_WINDOW_PATH,
          REGISTER_TASK_PROCESS_PATH, CACHE_LATENCY_PATH].includes(path) ? "POST" : null;
      if (method === null) return Response.json({ error: "Not found" }, { status: 404, headers: { "Cache-Control": "no-store" } });
      if (request.method !== method) {
        return Response.json({ error: "Method not allowed" }, { status: 405, headers: { Allow: method, "Cache-Control": "no-store" } });
      }
      if (path === SAMPLE_PATH) {
        const result = await sampleHost(config, context);
        writeEvent(createProbeCompletionEvent({ context: operation, operation: "sample", outcome: "handled" }));
        return Response.json(result, { headers: { "Cache-Control": "no-store" } });
      }
      if (path === CACHE_LATENCY_PATH) {
        return await postCacheLatency(request, cache, config.max_request_body_bytes,
          config.cache_probe.lifecycle_timeout_ms, requestDiagnostics);
      }
      if (path === REGISTER_TASK_PROCESS_PATH) {
        return await registerTaskProcess(request, profiles, config.max_request_body_bytes, requestDiagnostics,
          config.task_profile.lifecycle_timeout_ms);
      }
      return await postTaskProfile(path === START_TASK_PROFILE_PATH || path === START_ITEM_WINDOW_PATH ? "start" : "stop",
        request, profiles, config.max_request_body_bytes, requestDiagnostics,
        path === START_ITEM_WINDOW_PATH || path === STOP_ITEM_WINDOW_PATH ? "item" : "task",
        config.cache_probe.counters.enabled ? config.cache_probe.lifecycle_timeout_ms : undefined);
    } catch (error) {
      writeEvent(createProbeFailureEvent({ context: operation, type: "host_probe_failed" }));
      return probeErrorResponse(error);
    }
  };
  let closing: Promise<void> | undefined;
  handler.close = (): Promise<void> => {
    closing ??= (async () => {
      const results = await Promise.allSettled([profiles.shutdown(), cache.shutdown()]);
      const errors = results.filter(result => result.status === "rejected").map(result => result.reason);
      if (errors.length) {
        writeEvent(createProbeFailureEvent({ context: lifetime, type: "host_probe_cleanup_failed" }));
        throw new AggregateError(errors, "Host probe service cleanup failed");
      }
    })();
    return closing;
  };
  return handler;
}
