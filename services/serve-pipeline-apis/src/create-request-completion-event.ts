/** Which safe event says that a server answered one request: what, with which status and how fast? */
import { z } from "zod";
import { CloudEventSchema, createCloudEvent } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { PIPELINE_API_EVENT_SOURCE } from "./declare-event-source";

export const REQUEST_COMPLETION_EVENT_TYPE = "api_request_completed";
export const REQUEST_COMPLETION_EVENT_VERSION = "2026-12-25";
const completionContract = {
  version: REQUEST_COMPLETION_EVENT_VERSION,
  readCompatibility: "current_only; the process that supervises the server relays it",
  changelog: [{
    version: REQUEST_COMPLETION_EVENT_VERSION,
    change: "Record every request a server answers, under any plain server name.",
    why: "A new server logs its requests without a change to shared code.",
  }],
};
export const ServerNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export type ServerName = z.infer<typeof ServerNameSchema>;
// Only plain route text is logged. Anything else, a query string included, is left out rather than quoted.
const RoutePathSchema = z.string().max(256).regex(/^\/[A-Za-z0-9/._-]*$/);
const RequestCompletionDataSchema = z.strictObject({
  group: ServerNameSchema,
  method: z.string().regex(/^[A-Z]{1,16}$/),
  path: RoutePathSchema.nullable(),
  status: z.int().min(100).max(599),
  duration_ms: z.number().finite().nonnegative(),
}).meta(completionContract);
export const RequestCompletionEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(PIPELINE_API_EVENT_SOURCE),
  type: z.literal(REQUEST_COMPLETION_EVENT_TYPE),
  data: RequestCompletionDataSchema,
}).meta(completionContract);
export type RequestCompletionEvent = z.infer<typeof RequestCompletionEventSchema>;

export function createRequestCompletionEvent(input: {
  context: OperationMetadata; group: ServerName; method: string; path: string; status: number; duration_ms: number;
}): RequestCompletionEvent {
  return RequestCompletionEventSchema.parse(createCloudEvent({
    source: PIPELINE_API_EVENT_SOURCE, type: REQUEST_COMPLETION_EVENT_TYPE, context: input.context,
    data: {
      group: input.group,
      method: /^[A-Z]{1,16}$/.test(input.method) ? input.method : "OTHER",
      path: RoutePathSchema.safeParse(input.path).data ?? null,
      status: input.status,
      duration_ms: input.duration_ms,
    },
    parseData: value => RequestCompletionDataSchema.parse(value),
  }));
}
