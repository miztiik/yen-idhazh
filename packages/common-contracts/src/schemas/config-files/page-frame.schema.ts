/** How wide may config/appearance.json make the page, and which treatments may it draw with? */
import { z } from "zod";
import { reject } from "../primitives";
import { CONFIDENCE_RAMP } from "./confidence-ramp";

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);

export const FrameSchema = z.strictObject({
  reading_max_px: z.int().min(960).max(1600),
  console_max_px: z.int().min(1100).max(2000).nullable(),
  measure_ch: z.int().min(52).max(80),
  gutter_min_px: z.int().min(8).max(32),
  gutter_max_px: z.int().min(16).max(64),
  breakpoints_px: z.array(z.int()).length(3),
  zone_mark_rem: z.number().min(1).max(4),
  zone_rail_rem: z.number().min(8).max(24),
  zone_aside_rem: z.number().min(12).max(27),
}).superRefine((frame, ctx) => {
  if (frame.gutter_min_px > frame.gutter_max_px) {
    reject(ctx, "gutter_min_px must not exceed gutter_max_px", ["gutter_min_px"]);
  }
  // The day's aside replaces the item's rail at the wide breakpoint.
  if (frame.zone_aside_rem < frame.zone_rail_rem) {
    reject(ctx, "zone_aside_rem must not be narrower than zone_rail_rem", ["zone_aside_rem"]);
  }
  if (frame.console_max_px !== null && frame.console_max_px < frame.reading_max_px) {
    reject(ctx, "console_max_px must not be narrower than reading_max_px", ["console_max_px"]);
  }
  const widths = frame.breakpoints_px;
  if (widths.some((width, index) => index > 0 && width <= widths[index - 1]!)) {
    reject(ctx, "breakpoints_px must be three ascending, distinct widths", ["breakpoints_px"]);
  }
  if (widths[0]! <= frame.gutter_max_px * 2) reject(ctx, "breakpoints_px[0] must leave room for both gutters", ["breakpoints_px"]);
});

export const ThemeSchema = z.strictObject({
  gradient_enabled: z.boolean(),
  elevation_enabled: z.boolean(),
  display_face_enabled: z.boolean(),
  surface_tint_alpha: z.number().min(0).max(0.15),
  movement_good_light: Hex,
  movement_bad_light: Hex,
  movement_good_dark: Hex,
  movement_bad_dark: Hex,
}).superRefine((theme, ctx) => {
  for (const mode of ["light", "dark"] as const) {
    const good = theme[`movement_good_${mode}`];
    const bad = theme[`movement_bad_${mode}`];
    if (good === bad) reject(ctx, `movement_good_${mode} and movement_bad_${mode} must differ`, [`movement_bad_${mode}`]);
    const ramp: readonly string[] = CONFIDENCE_RAMP[mode];
    for (const [knob, colour] of [[`movement_good_${mode}`, good], [`movement_bad_${mode}`, bad]] as const) {
      if (ramp.includes(colour)) reject(ctx, `${knob} must not be a confidence ramp colour`, [knob]);
    }
  }
});
