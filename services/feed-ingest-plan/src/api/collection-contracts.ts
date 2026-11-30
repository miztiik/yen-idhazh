/** Which body-free payload starts or completes a run-owned collection? */
import { z } from "zod";
import {
  NonEmptySchema, PlanApiTimingSchema, PlannerStageContextSchema, PositiveCountSchema, TraceIdSchema, OperationMetadataSchema,
  RunIdSchema, SlugSchema, PlannerFailureSchema,
} from "@idhazh/common-contracts";
import { PlanControlsSchema } from "./plan-request";
import { RejectionStageResultSchema, StageWriteResultSchema } from "./stage-response.schema";

export const BeginCollectionSchema = z.strictObject({
  request: PlanControlsSchema,
});
export const CollectionReferenceSchema = z.strictObject({ traceId: TraceIdSchema });
export const CollectionExistsResponseSchema = z.strictObject({
  traceId: TraceIdSchema, exists: z.boolean(),
});
export const CollectionResponseSchema = OperationMetadataSchema.safeExtend({
  context: PlannerStageContextSchema,
  feeds: z.array(SlugSchema),
});
export const CompletedCollectionSchema = OperationMetadataSchema.safeExtend({
  discovered_articles: StageWriteResultSchema,
  rejected_articles: RejectionStageResultSchema,
});
export const CancelledCollectionSchema = OperationMetadataSchema.safeExtend({
  status: z.literal("cancelled"),
  rejected_articles: RejectionStageResultSchema, has_work: z.boolean(),
});
export const FinalizeCollectionRequestSchema = z.strictObject({
  traceId: TraceIdSchema, failure_code: NonEmptySchema.nullable(),
  failure: PlannerFailureSchema.nullable().default(null),
  collection_timing: z.strictObject({
    duration_ms: z.int().nonnegative(), status: z.enum(["completed", "failed"]),
  }),
});
export const FinalizedCollectionSchema = z.strictObject({
  traceId: TraceIdSchema, status: z.enum(["completed", "partial", "failed"]),
  failure_code: NonEmptySchema.nullable(), api_timings: z.array(PlanApiTimingSchema),
  failure: PlannerFailureSchema.nullable().default(null),
  rejected_articles: StageWriteResultSchema.refine(receipt => receipt.status === "empty"
    || (receipt.files.length === 1 && receipt.files[0]!.row_count > 0),
  "Final rejection output has one nonempty file or an explicit empty receipt").optional(),
}).superRefine((value, ctx) => {
  if ((value.status === "completed") !== (value.failure_code === null)) {
    ctx.addIssue({ code: "custom", message: "Only a completed collection has no failure cause" });
  }
  if (value.status !== "completed" && value.rejected_articles !== undefined) {
    ctx.addIssue({ code: "custom", path: ["rejected_articles"], message: "Only a completed collection can seal rejections" });
  }
});
export const ReleaseCollectionRequestSchema = z.strictObject({
  run_id: RunIdSchema, attempt: PositiveCountSchema,
});
export const ReleasedCollectionSchema = z.strictObject({
  run_id: RunIdSchema, attempt: PositiveCountSchema, released: z.boolean(),
});
