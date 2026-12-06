/** Which standalone judge diagnostics are safe to relay to the task log? */
import { z } from "zod";
import {
  CloudEventSchema,
  RunIdSchema,
  SlugSchema,
  createCloudEvent,
  readTraceContext,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";

const EVENT_SOURCE = "/services/model-guardrails";
const EVENT_TYPE = "model_guardrails.judge_progress";
const CountSchema = z.int().nonnegative();
const CaseSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("calibration"), ordinal: CountSchema.positive() }),
  z.strictObject({ kind: z.literal("canary"), id: SlugSchema }),
]);
const SlotSchema = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("idle") }),
  z.strictObject({
    state: z.literal("processing"),
    task_id: CountSchema,
    prompt_tokens_processed: CountSchema,
    tokens_decoded: CountSchema,
  }),
]);
const ProgressSchema = z.strictObject({
  run_id: RunIdSchema,
  attempt: CountSchema.positive(),
  step: z.enum(["batch", "apply-template", "completions"]),
  case: CaseSchema.nullable(),
  phase: z.enum(["started", "waiting", "finished"]),
  elapsed_ms: CountSchema,
  outcome: z.enum(["success", "skipped", "failed", "timed_out", "cancelled"]).nullable(),
  model_slot: SlotSchema.nullable(),
});
const JudgeEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(EVENT_SOURCE),
  type: z.literal(EVENT_TYPE),
  data: ProgressSchema,
});

export type JudgeProgress = z.infer<typeof ProgressSchema>;
export type JudgeSlot = z.infer<typeof SlotSchema>;
export type JudgeProgressEvent = z.infer<typeof JudgeEventSchema>;
export type JudgeExecution = Pick<JudgeProgress, "run_id" | "attempt">;

export function createJudgeProgress(context: OperationMetadata, data: JudgeProgress): JudgeProgressEvent {
  return JudgeEventSchema.parse(createCloudEvent({
    source: EVENT_SOURCE,
    type: EVENT_TYPE,
    context,
    data,
    parseData: value => ProgressSchema.parse(value),
  }));
}

export function readJudgeProgress(
  raw: unknown,
  expected: JudgeExecution & Pick<OperationMetadata, "traceId">,
): ApiDiagnostic<never, JudgeProgress> {
  if (raw === null || typeof raw !== "object" || !("type" in raw) || raw.type !== EVENT_TYPE) {
    return { kind: "ignored" };
  }
  const event = JudgeEventSchema.safeParse(raw);
  if (!event.success) return { kind: "invalid" };
  const { traceparent, tracestate, data } = event.data;
  if (data.run_id !== expected.run_id || data.attempt !== expected.attempt ||
      readTraceContext({ traceparent, tracestate })?.traceId !== expected.traceId) {
    return { kind: "invalid" };
  }
  return { kind: "native_event", createEvent: () => event.data };
}
