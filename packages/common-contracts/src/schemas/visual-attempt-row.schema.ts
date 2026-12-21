/** What one settled visual decision contributes to the Python-owned attempts ledger. */
import { z } from "zod";
import {
  CountSchema, DateStampSchema, DigestItemIdSchema, RunIdSchema, SchemaVersionSchema,
  Sha256Schema, reject,
} from "./primitives";
import { ItemHealthElementClassSchema } from "./item-health-row.schema";
import {
  VisualNoneReasonSchema, VisualStateSchema, VisualTypeSchema, VisualValidatorCheckSchema,
} from "./visual-decision.schema";

export const VISUAL_ATTEMPT_ROW_VERSION = "2026-11-25";
export const VisualFamilySchema = z.enum(["chart", "composition", "diagram", "infographic"]);
const ModelReasonSchema = z.string().superRefine((text, ctx) => {
  if (
    Array.from(text).length > 500
    || text.trim().split(/\p{White_Space}+/u).filter(Boolean).length < 1
    || text.trim().split(/\p{White_Space}+/u).filter(Boolean).length > 20
    || /[<>`]/u.test(text)
    || [...text].some(character => character !== "\t" && /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u.test(character))
  ) reject(ctx, "model reason must be one short plain-text line");
});

export const VisualAttemptRowSchema = z.strictObject({
  version: SchemaVersionSchema.default(VISUAL_ATTEMPT_ROW_VERSION),
  date: DateStampSchema,
  run_id: RunIdSchema,
  item_id: DigestItemIdSchema,
  decision: z.enum(["visual", "none"]),
  none_reason: VisualNoneReasonSchema.nullable().default(null),
  model_reason: ModelReasonSchema.nullable().default(null),
  rejection_reason: VisualValidatorCheckSchema.nullable().default(null),
  potential_primary: ItemHealthElementClassSchema.nullable().default(null),
  family: VisualFamilySchema.nullable().default(null),
  elements_found: CountSchema.nullable().default(null),
  downgrade_depth: CountSchema.nullable().default(null),
  marks: CountSchema.nullable().default(null),
  state: VisualStateSchema,
  visual_id: Sha256Schema.nullable().default(null),
  planned_type: VisualTypeSchema.nullable().default(null),
  rendered_type: VisualTypeSchema.nullable().default(null),
  gate_floor_applied: z.boolean().nullable().default(null),
}).superRefine((row, ctx) => {
  if (row.decision === "none") {
    if (row.planned_type !== null || row.rendered_type !== null || row.state !== "absent" || row.marks !== null) {
      reject(ctx, "an attempt that proposed nothing cannot have rendered");
    }
  } else {
    if (row.none_reason !== null && row.state !== "absent") reject(ctx, "a refusing gate records an absent visual");
    if (row.planned_type !== null) {
      if ((row.rendered_type !== null) !== (row.state === "rendered")) reject(ctx, "a typed rendered outcome records its delivered type");
      if (row.rendered_type === null && row.marks !== null) reject(ctx, "only delivery records marks");
      if (row.downgrade_depth !== null && row.rendered_type !== null) {
        if (row.marks === null || row.marks < 1) reject(ctx, "a rendered type records delivered marks");
        if (row.rendered_type !== row.planned_type && row.downgrade_depth === 0) reject(ctx, "a replacement has positive depth");
      }
    }
  }
  if (row.rendered_type !== null && row.planned_type === null) reject(ctx, "a delivered type requires its original request");
  if (row.gate_floor_applied !== null && (row.planned_type === null || row.downgrade_depth === null || row.downgrade_depth === 0)) {
    reject(ctx, "floor evidence requires a reached downgrade rung");
  }
});

export type VisualAttemptRow = z.infer<typeof VisualAttemptRowSchema>;
export const VisualAttemptRowContract = {
  schema: VisualAttemptRowSchema, schemaVersion: VISUAL_ATTEMPT_ROW_VERSION,
} as const;
