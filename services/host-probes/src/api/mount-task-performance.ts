/** Mount task recording with the existing machine listener's diagnostic format. */
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { createTaskPerformanceHandler } from "@idhazh/task-performance/api";
import type { TaskPerformanceRecordingOptions } from "@idhazh/task-performance/api";
import { createProbeCompletionEvent, createProbeFailureEvent } from "./create-probe-event";
import type { ProbeEventOutput } from "./create-probe-event";

export function mountTaskPerformance(
  maxRequestBodyBytes: number, recording?: TaskPerformanceRecordingOptions,
  writeEvent: ProbeEventOutput = writeEventLine,
) {
  return createTaskPerformanceHandler({
    maxRequestBodyBytes, ...(recording === undefined ? {} : { recording }),
    report: (context, outcome) => writeEvent(outcome === "failed"
      ? createProbeFailureEvent({ context, type: "host_probe_failed" })
      : createProbeCompletionEvent({ context, operation: "record-task-performance", outcome })),
  });
}
