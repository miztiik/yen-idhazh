/** Which frame settings may the CSS producer render? */
import { z } from "zod";

export const FrameCssFieldsSchema = z.object({
  reading_max_px: z.int().min(960).max(1600),
  console_max_px: z.int().min(1100).max(2000).nullable(),
  measure_ch: z.int().min(52).max(80),
  gutter_min_px: z.int().min(8).max(32),
  gutter_max_px: z.int().min(16).max(64),
  zone_mark_rem: z.number().min(1).max(4),
  zone_rail_rem: z.number().min(8).max(24),
  zone_aside_rem: z.number().min(12).max(27),
});

export const FrameCssSchema = FrameCssFieldsSchema.superRefine((frame, context) => {
  if (frame.gutter_min_px > frame.gutter_max_px) {
    context.addIssue({ code: "custom", path: ["gutter_min_px"], message: "must not exceed gutter_max_px" });
  }
  if (frame.zone_aside_rem < frame.zone_rail_rem) {
    context.addIssue({ code: "custom", path: ["zone_aside_rem"], message: "must not be narrower than zone_rail_rem" });
  }
  if (frame.console_max_px !== null && frame.console_max_px < frame.reading_max_px) {
    context.addIssue({ code: "custom", path: ["console_max_px"], message: "must not be narrower than reading_max_px" });
  }
});
