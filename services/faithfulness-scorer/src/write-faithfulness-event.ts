/** Emit traced scorer events without logging any request text or private binding. */
import { CloudEventSchema, createCloudEvent, readCloudEvent } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { recordEventLine } from "@idhazh/serve-pipeline-apis/event-line";
import { z } from "zod";
import { EVALUATE_VERSION, VERSION } from "./declare-faithfulness-api";

export const FAITHFULNESS_EVENT_SOURCE = "/services/faithfulness-scorer";

export const FaithfulnessEventDataSchema = z.strictObject({
  version: z.enum([VERSION, EVALUATE_VERSION]),
  outcome: z.enum([
    "ready",
    "stopped",
    "completed",
    "partial",
    "refused",
    "failed",
    "cancelled",
    "unavailable",
  ]),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/).optional(),
});
export type FaithfulnessEventData = z.infer<typeof FaithfulnessEventDataSchema>;

export const FaithfulnessEventSchema = CloudEventSchema.safeExtend({
  source: z.literal(FAITHFULNESS_EVENT_SOURCE),
  type: z.enum(["faithfulness-scorer.lifecycle", "faithfulness-scorer.request"]),
  data: FaithfulnessEventDataSchema,
});
export type FaithfulnessEvent = z.infer<typeof FaithfulnessEventSchema>;

export function writeFaithfulnessEvent(
  type: "faithfulness-scorer.lifecycle" | "faithfulness-scorer.request",
  context: OperationMetadata,
  data: Omit<FaithfulnessEventData, "version">,
  version: typeof VERSION | typeof EVALUATE_VERSION = VERSION,
) {
  const event = createCloudEvent({
    source: FAITHFULNESS_EVENT_SOURCE,
    type,
    context,
    data: { version, ...data },
    parseData: value => FaithfulnessEventDataSchema.parse(value),
  });
  console.error(recordEventLine(event));
}

export function decodeFaithfulnessDiagnostic(
  raw: unknown,
): ApiDiagnostic<never, FaithfulnessEventData> {
  const parsed = FaithfulnessEventSchema.safeParse(raw);
  if (!parsed.success) return { kind: "invalid" };
  return {
    kind: "native_event",
    createEvent: () => readCloudEvent(parsed.data, value => FaithfulnessEventDataSchema.parse(value)),
  };
}
