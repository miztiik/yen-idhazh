/** Which config/idhazh.json knobs decide where each story sits on the published page? */
import { z } from "zod";
import { reject } from "../primitives";

const Count = z.int().min(1);

export const AssembleKnobsSchema = z.strictObject({
  top_stories_api: z.strictObject({
    enabled: z.boolean(),
    request_timeout_seconds: z.number().gt(0).max(60),
    max_response_bytes: z.int().min(4096),
  }),
});

export const PlacementKnobsSchema = z.strictObject({
  head_items: z.int().min(0),
  max_desk_in_head: Count,
  head_no_repeat: z.int().min(0),
  freshness_offset_hours: z.number().min(0),
  freshness_scale_hours: z.number().gt(0),
  freshness_decay_at_scale: z.number().gt(0).max(1),
}).superRefine((placement, ctx) => {
  if (placement.head_no_repeat > placement.head_items) {
    reject(ctx, "head_no_repeat is a window inside the head, so it cannot exceed head_items", ["head_no_repeat"]);
  }
});

export const LensWeightKnobsSchema = z.strictObject({
  counterfactual_multiplier: z.number().gt(0),
  counterfactual_refused_per_desk: z.int().min(0),
  window_days: Count,
});
