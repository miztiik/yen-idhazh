/** Serve the standalone machine commands on one loopback listener. */
import { createRootContext, OperationMetadataSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { RECORD_TASK_PERFORMANCE_PATH } from "@idhazh/task-performance/api";
import type { TaskPerformanceRecordingOptions } from "@idhazh/task-performance/api";
import { configureJobProfiles } from "../config";
import type { ProbeConfig } from "../config";
import { createProbeFailureEvent } from "./create-probe-event";
import { mountTaskPerformance } from "./mount-task-performance";
import { createSampleHandler } from "./server";
import type { ProbeDiagnosticOptions } from "./server";
import { probeErrorResponse } from "./task-profile-route";

// Bun's zero disables its idle timer; only the configured sampling delay applies.
const DISABLED_IDLE_TIMEOUT = 0;

export function serveSamples(
  config: ProbeConfig, diagnostics: ProbeDiagnosticOptions = {}, recording?: TaskPerformanceRecordingOptions,
) {
  const lifetime = OperationMetadataSchema.parse(diagnostics.lifetimeContext ?? createRootContext());
  const writeEvent = diagnostics.writeEvent ?? writeEventLine;
  const profileConfig = recording === undefined ? config
    : configureJobProfiles(config, recording.settings.observability.memory_profiling_enabled);
  const probes = createSampleHandler(profileConfig, {}, undefined, { lifetimeContext: lifetime, writeEvent });
  const tasks = mountTaskPerformance(config.max_request_body_bytes, recording, writeEvent);
  const server = Bun.serve({
    hostname: config.listen_host,
    port: config.listen_port,
    idleTimeout: DISABLED_IDLE_TIMEOUT,
    maxRequestBodySize: config.max_request_body_bytes,
    fetch: request => new URL(request.url).pathname === RECORD_TASK_PERFORMANCE_PATH
      ? tasks.fetch(request) : probes(request),
    error: probeErrorResponse,
  });
  let stopping: Promise<void> | undefined;
  return {
    url: server.url,
    stop(closeActiveConnections = false): Promise<void> {
      stopping ??= (async () => {
        const results = await Promise.allSettled([probes.close(), tasks.close(), server.stop(closeActiveConnections)]);
        const failures = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
        if (failures.length) {
          writeEvent(createProbeFailureEvent({ context: lifetime, type: "host_probe_cleanup_failed" }));
          throw new AggregateError(failures, "Machine listener cleanup failed");
        }
      })();
      return stopping;
    },
  };
}
