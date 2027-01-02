/** Which CloudEvents report each Thinkle step, holding counts and ids but no story text? */
import { z } from "zod";
import {
  CloudEventSchema, CountSchema, createCloudEvent, DigestItemIdSchema, NonNegativeSchema,
} from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { THINKLE_API_VERSION, ThinkleJudgementSchema, ThinkleRefusalCodeSchema } from "./declare-thinkle-contracts";

export const THINKLE_EVENT_SOURCE = "/services/thinkle" as const;

const meta = {
  version: THINKLE_API_VERSION,
  readCompatibility: "current_only; diagnostic readers and writers change together",
  changelog: [{ version: THINKLE_API_VERSION, change: "Declare ranking, picking, writing, judging and failure events." }],
};

const DATA_SCHEMAS = {
  thinkle_ranked: z.strictObject({
    items_in_day: CountSchema, items_set_aside: CountSchema, items_sent: CountSchema, duration_ms: NonNegativeSchema,
  }).meta(meta),
  thinkle_screened: z.strictObject({
    screened: CountSchema, kept: CountSchema, failed_batches: CountSchema, duration_ms: NonNegativeSchema,
  }).meta(meta),
  thinkle_picked: z.strictObject({
    picked_by: z.enum(["model", "code"]), picks: CountSchema, duration_ms: NonNegativeSchema,
  }).meta(meta),
  thinkle_written: z.strictObject({
    item_id: DigestItemIdSchema, reasoning: z.boolean(), rewrite: z.boolean(), duration_ms: NonNegativeSchema,
  }).meta(meta),
  thinkle_judged: z.strictObject({
    item_id: DigestItemIdSchema,
    status: ThinkleJudgementSchema.shape.status,
    block_reason: ThinkleJudgementSchema.shape.block_reason,
    real_names: CountSchema,
    duration_ms: NonNegativeSchema,
  }).meta(meta),
  thinkle_failed: z.strictObject({
    code: ThinkleRefusalCodeSchema,
    // Error names only: a message can quote a reply or a story.
    cause: z.array(z.string().max(80)).max(4),
    duration_ms: NonNegativeSchema,
  }).meta(meta),
} as const;

export type ThinkleEventType = keyof typeof DATA_SCHEMAS;
export type ThinkleEventData<Type extends ThinkleEventType> = z.input<(typeof DATA_SCHEMAS)[Type]>;

const Envelope = CloudEventSchema.safeExtend({ source: z.literal(THINKLE_EVENT_SOURCE) });

export const ThinkleEventSchema = z.discriminatedUnion("type", [
  Envelope.safeExtend({ type: z.literal("thinkle_ranked"), data: DATA_SCHEMAS.thinkle_ranked }),
  Envelope.safeExtend({ type: z.literal("thinkle_screened"), data: DATA_SCHEMAS.thinkle_screened }),
  Envelope.safeExtend({ type: z.literal("thinkle_picked"), data: DATA_SCHEMAS.thinkle_picked }),
  Envelope.safeExtend({ type: z.literal("thinkle_written"), data: DATA_SCHEMAS.thinkle_written }),
  Envelope.safeExtend({ type: z.literal("thinkle_judged"), data: DATA_SCHEMAS.thinkle_judged }),
  Envelope.safeExtend({ type: z.literal("thinkle_failed"), data: DATA_SCHEMAS.thinkle_failed }),
]).meta(meta);
export type ThinkleEvent = z.infer<typeof ThinkleEventSchema>;

export function createThinkleEvent<Type extends ThinkleEventType>(
  type: Type, context: OperationMetadata, data: ThinkleEventData<Type>,
): ThinkleEvent {
  return ThinkleEventSchema.parse(createCloudEvent({
    source: THINKLE_EVENT_SOURCE, type, context, data,
    parseData: value => DATA_SCHEMAS[type].parse(value),
  }));
}
