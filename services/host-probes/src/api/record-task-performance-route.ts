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
    task_kind: measurement.task_kind,
    outcome: measurement.outcome,
    subject_id: measurement.subject_id,
    started_at: measurement.started_at,
    finished_at: measurement.finished_at,
    host_unit_id: measurement.host_unit_id,
    elapsed_ms: measurement.elapsed_ms,
    machine_cpu_busy_pct: measurement.machine_cpu_busy_pct,
    machine_cpu_steal_pct: measurement.machine_cpu_steal_pct,
    machine_memory_available_min_kib: measurement.machine_memory_available_min_kib,
    worker_rss_peak_kib: measurement.worker_rss_peak_kib,
    worker_cpu_time_ms: measurement.worker_cpu_time_ms,
    model_load_ms: measurement.model_load_ms,
    server_prompt_seconds: measurement.server_prompt_seconds,
    server_prompt_tokens: measurement.server_prompt_tokens,
    model_calls: measurement.model_calls,
    tokens_in: measurement.tokens_in,
    tokens_out: measurement.tokens_out,
    model_seconds: measurement.model_seconds,
    server_generation_tokens: measurement.server_generation_tokens ?? null,
    server_generation_seconds: measurement.server_generation_seconds ?? null,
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
