/** Emit safe, traced lifecycle and work evidence from the native encoder. */
import { writeSync } from "node:fs";
import { CloudEventSchema, createCloudEvent, createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { ENCODER_VERSION, EncoderErrorCodeSchema, EncoderWorkSchema } from "./declare-encoder-contracts";

const source = "/services/text-encoder";
const LifecycleData = z.union([
  z.strictObject({ version: z.literal(ENCODER_VERSION),
    phase: z.enum(["started", "verifying-assets", "ready", "stopped"]) }),
  z.strictObject({ version: z.literal(ENCODER_VERSION), phase: z.literal("failed"),
    code: z.enum(["STARTUP_FAILED", "SHUTDOWN_FAILED", "TASK_FAILED", "PERFORMANCE_FAILED"]) }),
]);
const RequestData = z.union([
  z.strictObject({ version: z.literal(ENCODER_VERSION), phase: z.literal("completed"), work: EncoderWorkSchema }),
  z.strictObject({ version: z.literal(ENCODER_VERSION), phase: z.literal("refused"), code: EncoderErrorCodeSchema }),
  z.strictObject({ version: z.literal(ENCODER_VERSION), phase: z.literal("failed"),
    code: EncoderErrorCodeSchema, work: EncoderWorkSchema }),
]);
const NativeEvent = CloudEventSchema.safeExtend({ source: z.literal(source) });
export const EncoderEventSchema = z.discriminatedUnion("type", [
  NativeEvent.safeExtend({ type: z.literal("text-encoder.lifecycle"), data: LifecycleData }),
  NativeEvent.safeExtend({ type: z.literal("text-encoder.request"), data: RequestData }),
]).meta({
  version: ENCODER_VERSION,
  readCompatibility: "current_only; diagnostics are decoded by the task that owns this encoder",
  changelog: [{ version: ENCODER_VERSION, change: "Record native lifecycle and counted work using shared trace context." }],
});
export type EncoderEvent = z.infer<typeof EncoderEventSchema>;

export function requestContext(request: Request, parent: OperationMetadata) {
  const trace = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return createChildContext(trace ?? parent);
}

export function emitEncoderEvent(
  type: EncoderEvent["type"],
  data: z.input<typeof LifecycleData> | z.input<typeof RequestData>,
  context: OperationMetadata,
) {
  const event = EncoderEventSchema.parse(createCloudEvent({
    source,
    type,
    context,
    data,
    parseData: value => type === "text-encoder.lifecycle" ? LifecycleData.parse(value) : RequestData.parse(value),
  }));
  writeSync(process.stderr.fd, `${recordEventLine(event)}\n`);
}
