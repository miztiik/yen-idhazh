/** Which fields of a worker's saved item summary and health row may a TypeScript reader depend on? */
import { z } from "zod";
import { CountSchema } from "./primitives";
import { ItemHealthFailureCodeSchema } from "./item-health-failure.schema";

// These are read projections of the worker's saved files, not a new persisted format. Each reader ignores
// every field it does not name, so the worker may add fields without breaking it.
export const WORKER_SUMMARY_SUFFIX = ".summary.json";
export const WORKER_HEALTH_SUFFIX = ".health.json";
// The private capture of the summary call, in the worker's captures directory.
export const WORKER_SUMMARY_CAPTURE_SUFFIX = ".summary.json";

export const WorkerSummaryCaptureReadSchema = z.looseObject({
  finish_reason: z.string(),
  reply: z.string().nullable(),
});
export type WorkerSummaryCaptureRead = z.infer<typeof WorkerSummaryCaptureReadSchema>;

export const WorkerSummaryReadSchema = z.looseObject({
  status: z.enum(["ok", "failed", "skipped"]),
  title: z.string().nullable().default(null),
  summary: z.string().nullable().default(null),
  failure_code: ItemHealthFailureCodeSchema.nullable().default(null),
  input_tokens: CountSchema.default(0),
  output_tokens: CountSchema.default(0),
  duration_ms: CountSchema.default(0),
});
export type WorkerSummaryRead = z.infer<typeof WorkerSummaryReadSchema>;

export const WorkerHealthReadSchema = z.looseObject({
  outcome: z.enum(["ok", "failed"]),
  code: ItemHealthFailureCodeSchema.nullable().default(null),
});
export type WorkerHealthRead = z.infer<typeof WorkerHealthReadSchema>;
