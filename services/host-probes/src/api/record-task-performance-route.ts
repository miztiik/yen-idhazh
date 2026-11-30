/** Which bounded command files an already measured terminal task record? */
import type { z } from "zod";
import { CurrentTaskPerformanceRowSchema, TASK_PERFORMANCE_VERSION } from "@idhazh/common-contracts";
import { TaskPerformanceRequestError } from "../persist-task-performance";
import type { createTaskPerformanceRecorder } from "../persist-task-performance";
import { readCommandBody } from "./command-body";
import type { ProbeRequestDiagnostics } from "./command-body";
import { createProbeCompletionEvent, createProbeFailureEvent } from "./create-probe-event";
import { RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema } from "./record-task-performance-schema";

export { RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema };

// The release date identifies this native wire format, not the stored row's schema version.
export const RECORD_TASK_PERFORMANCE_PATH = "/api/2026-11-26/record-task-performance";

function toStoredRow({ date, writer, measurement }: z.infer<typeof RecordTaskPerformanceRequestSchema>) {
  return CurrentTaskPerformanceRowSchema.parse({
    version: TASK_PERFORMANCE_VERSION, date,
    run_id: writer.run_id, pipeline_name: writer.pipeline_name, task_name: writer.task_name, shard: writer.shard,
    ...measurement,
  });
}

export async function postRecordTaskPerformance(
  request: Request, recorder: ReturnType<typeof createTaskPerformanceRecorder> | undefined, maxBytes: number,
  diagnostics: ProbeRequestDiagnostics,
): Promise<Response> {
  const input = RecordTaskPerformanceRequestSchema.parse(await readCommandBody(request, maxBytes, diagnostics));
  const headers = { "Cache-Control": "no-store" };
  let result: z.infer<typeof RecordTaskPerformanceResponseSchema>;
  try {
    if (recorder === undefined) throw new TaskPerformanceRequestError(403, "Task performance requires a trusted launch context");
    result = RecordTaskPerformanceResponseSchema.parse(await recorder.record(toStoredRow(input), input.writer));
  } catch (error) {
    diagnostics.writeEvent(createProbeFailureEvent({ context: diagnostics.context, type: "host_probe_failed" }));
    return error instanceof TaskPerformanceRequestError
      ? Response.json({ error: error.message }, { status: error.status, headers })
      : Response.json({ error: "Task performance persistence failed" }, { status: 500, headers });
  }
  diagnostics.writeEvent(createProbeCompletionEvent({
    context: diagnostics.context, operation: "record-task-performance", outcome: result.status,
  }));
  return Response.json(result, { headers });
}
