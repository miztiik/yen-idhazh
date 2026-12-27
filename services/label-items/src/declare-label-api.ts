/** What may a caller ask the labelling API, and what does it answer? */
import { z } from "zod";
import { RelPathSchema, SlugSchema } from "@idhazh/common-contracts";
import { LabelTagSchema } from "./declare-label-row";
import { declareReferenceCommand } from "./declare-reference-command";

export const LABEL_API_VERSION = "2026-12-27";
const route = <Name extends string>(name: Name) => `/api/${LABEL_API_VERSION}/${name}` as const;
export const HEALTH_PATH = route("get-label-health");
export const QUEUE_PATH = route("get-label-queue");
export const ITEM_PATH = route("get-label-item");
export const RECORD_PATH = route("record-label");
export const REFERENCE_PATH = route("run-reference-command");

const version = z.literal(LABEL_API_VERSION);
// Which draw, and which evidence package under the checkout, a sitting reads.
const sitting = { draw_id: SlugSchema.optional(), evidence: RelPathSchema.optional() };

export const QueueRequestSchema = z.strictObject(sitting);
export const ItemRequestSchema = z.strictObject({ ...sitting, labeller: SlugSchema, skip: z.array(SlugSchema).default([]) });
/** A verdict for the item last served to this labeller: the tag, where "none" means nothing unsupported. */
export const RecordRequestSchema = z.strictObject({
  labeller: SlugSchema, label_id: SlugSchema, tag: LabelTagSchema, note: z.string().default(""),
});
/** Paths stay under the checkout: the API reads and writes nothing outside it. */
export const ReferenceRequestSchema = declareReferenceCommand(RelPathSchema);

export const HealthResponseSchema = z.strictObject({ version, status: z.literal("ok") });
export const QueueResponseSchema = z.strictObject({
  version, draw_id: z.string(), scorer_version: z.string(), queued: z.int().nonnegative(), lines: z.array(z.string()),
});
export const ItemResponseSchema = z.strictObject({
  version, draw_id: z.string(),
  item: z.strictObject({
    label_id: SlugSchema, position: z.int().positive(), total: z.int().positive(), date: z.string(),
    source_url: z.string(), title: z.string().nullable(), premise: z.string(), summary: z.string(),
  }).nullable(),
});
export const RecordResponseSchema = z.strictObject({ version, written: z.int().min(0).max(1) });
export const ReferenceResponseSchema = z.strictObject({
  version, exit_code: z.int().min(0).max(2), lines: z.array(z.string()),
});

export const RefusalCodeSchema = z.enum([
  "INVALID_REQUEST", "BODY_TOO_LARGE", "UNKNOWN_LABELLER", "NOT_SERVED", "REFUSED", "NOT_FOUND", "OPERATION_FAILED",
]);
export const RefusalSchema = z.strictObject({ version, code: RefusalCodeSchema, message: z.string().optional() });
