/** Which bounded command files an already measured terminal task record? */
import type { z } from "zod";
import { ZodError } from "zod";
import {
  createChildContext, createRootContext, CurrentTaskPerformanceRowSchema, readTraceContext, TASK_PERFORMANCE_VERSION,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createTaskPerformanceRecorder, TaskPerformanceRequestError } from "./persist-task-performance";
import type { TaskPerformanceRecordingOptions, TaskPerformanceResult } from "./persist-task-performance";
import { RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema } from "./record-task-performance-schema";

export { RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema };
export { loadTaskPerformanceRegistration, TASK_PERFORMANCE_PRODUCER, verifyTaskPerformanceReceipt } from "./persist-task-performance";
export type { TaskPerformanceRecordingOptions } from "./persist-task-performance";

// The release date identifies this native wire format, not the stored row's schema version.
export const RECORD_TASK_PERFORMANCE_PATH = "/api/2026-12-10/record-task-performance";

function toStoredRow({ date, writer, measurement }: z.infer<typeof RecordTaskPerformanceRequestSchema>) {
  return CurrentTaskPerformanceRowSchema.parse({
    version: TASK_PERFORMANCE_VERSION, date,
    run_id: writer.run_id, pipeline_name: writer.pipeline_name, task_name: writer.task_name, shard: writer.shard,
    ...measurement,
  });
}

export function createTaskPerformanceHandler(options: {
  maxRequestBodyBytes: number;
  recording?: TaskPerformanceRecordingOptions;
  report: (context: OperationMetadata, outcome: TaskPerformanceResult["status"] | "failed") => void;
}) {
  const recorder = options.recording === undefined ? undefined : createTaskPerformanceRecorder(options.recording);
  const headers = { "Cache-Control": "no-store" };
  return {
    async fetch(request: Request): Promise<Response> {
      if (new URL(request.url).pathname !== RECORD_TASK_PERFORMANCE_PATH) {
        return Response.json({ error: "Not found" }, { status: 404, headers });
      }
      if (request.method !== "POST") {
        return Response.json({ error: "Method not allowed" }, { status: 405, headers: { ...headers, Allow: "POST" } });
      }
      const parent = readTraceContext({
        traceparent: request.headers.get("traceparent") ?? undefined,
        tracestate: request.headers.get("tracestate") ?? undefined,
      });
      const context = parent === undefined ? createRootContext() : createChildContext(parent);
      let input: z.infer<typeof RecordTaskPerformanceRequestSchema>;
      let row: ReturnType<typeof toStoredRow>;
      try {
        input = RecordTaskPerformanceRequestSchema.parse(await readOperatorCommand(request, options.maxRequestBodyBytes));
        row = toStoredRow(input);
      } catch (error) {
        options.report(context, "failed");
        if (error instanceof CommandBodyError) {
          return Response.json({ error: error.message }, { status: error.status, headers });
        }
        if (error instanceof ZodError || error instanceof SyntaxError) {
          return Response.json({ error: "Invalid task performance request" }, { status: 400, headers });
        }
        return Response.json({ error: "Task performance command failed" }, { status: 500, headers });
      }
      try {
        if (recorder === undefined) throw new TaskPerformanceRequestError(403, "Task performance requires a trusted launch context");
        const result = RecordTaskPerformanceResponseSchema.parse(await recorder.record(row, input.writer));
        options.report(context, result.status);
        return Response.json(result, { headers });
      } catch (error) {
        options.report(context, "failed");
        if (error instanceof TaskPerformanceRequestError) {
          return Response.json({ error: error.message }, { status: error.status, headers });
        }
        return Response.json({ error: "Task performance persistence failed" }, { status: 500, headers });
      }
    },
    async close(): Promise<void> { await recorder?.close(); },
  };
}
