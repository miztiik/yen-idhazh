/** Emit safe, traced lifecycle and work evidence from the search encoder. */
import { writeSync } from "node:fs";
import { CloudEventSchema, createCloudEvent, createChildContext, readTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { EncoderErrorCodeSchema, EncoderWorkSchema } from "./declare-encoder-contracts";
import { SEARCH_VERSION, SearchIdentitySchema } from "./declare-search-contracts";

const source = "/services/text-encoder/search-encoder";
const version = z.literal(SEARCH_VERSION);
const duration = z.number().finite().nonnegative();
// Resident memory when the event is written; the stopped reading includes the memory the served work grew.
const rssBytes = z.int().positive();
const LifecycleData = z.union([
  z.strictObject({ version, phase: z.enum(["started", "verifying-assets"]) }),
  z.strictObject({
    version, phase: z.literal("ready"), encoder: SearchIdentitySchema, load_ms: duration, rss_bytes: rssBytes,
  }),
  z.strictObject({ version, phase: z.literal("stopped"), rss_bytes: rssBytes }),
  z.strictObject({
    version, phase: z.literal("failed"), code: z.enum(["STARTUP_FAILED", "SHUTDOWN_FAILED", "TASK_FAILED"]),
  }),
]);
const RequestData = z.union([
  z.strictObject({ version, phase: z.literal("completed"), work: EncoderWorkSchema, queue_ms: duration }),
  z.strictObject({ version, phase: z.literal("refused"), code: EncoderErrorCodeSchema }),
  z.strictObject({ version, phase: z.literal("failed"), code: EncoderErrorCodeSchema, work: EncoderWorkSchema }),
]);
const NativeEvent = CloudEventSchema.safeExtend({ source: z.literal(source) });
export const SearchEventSchema = z.discriminatedUnion("type", [
  NativeEvent.safeExtend({ type: z.literal("search-encoder.lifecycle"), data: LifecycleData }),
  NativeEvent.safeExtend({ type: z.literal("search-encoder.request"), data: RequestData }),
]).meta({
  version: SEARCH_VERSION,
  readCompatibility: "current_only; diagnostics are decoded by the task that owns this encoder",
  changelog: [{ version: SEARCH_VERSION, change: "Record the search encoder's lifecycle and counted work using shared trace context." }],
});
export type SearchEvent = z.infer<typeof SearchEventSchema>;

export function requestContext(request: Request, parent: OperationMetadata) {
  const trace = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return createChildContext(trace ?? parent);
}

export function emitSearchEvent(
  type: SearchEvent["type"],
  data: z.input<typeof LifecycleData> | z.input<typeof RequestData>,
  context: OperationMetadata,
) {
  const event = SearchEventSchema.parse(createCloudEvent({
    source,
    type,
    context,
    data,
    parseData: value => type === "search-encoder.lifecycle" ? LifecycleData.parse(value) : RequestData.parse(value),
  }));
  writeSync(process.stderr.fd, `${recordEventLine(event)}\n`);
}
