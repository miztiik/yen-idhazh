/** How may config/appearance.json draw charts: their size, geometry, story fills, icons and motion? */
import { z } from "zod";
import { reject } from "../primitives";

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
const px = (least: number, most: number) => z.int().min(least).max(most);
const upTo = (most: number) => z.number().gt(0).max(most);

/** An SVG dash array: `none`, or positive whole lengths separated by single spaces. */
const DashArray = z.string().regex(/^(?:none|0*[1-9][0-9]*(?: 0*[1-9][0-9]*)*)$/);

const StoryGeometry = z.strictObject({
  row_height_px: px(32, 64),
  row_padding_share: upTo(0.4),
  bar_height_share: upTo(0.8),
  axis_band_px: px(16, 64),
  axis_line_width_px: upTo(3),
  axis_label_offset_px: px(8, 32),
  mark_outline_width_px: upTo(3),
  value_gutter_share: upTo(0.4),
  value_gap_px: px(2, 24),
  bar_corner_radius_px: px(0, 12),
  dot_radius_px: z.number().min(2).max(10),
  dot_category_label_share: upTo(0.5),
  slope_header_band_px: px(20, 64),
  slope_footer_band_px: px(16, 64),
  slope_min_height_px: px(80, 320),
  slope_column_share: z.number().min(0.25).max(0.45),
  slope_line_width_px: upTo(5),
  slope_highlight_line_width_px: upTo(6),
  line_min_height_px: px(120, 320),
  line_axis_margin_left_px: px(32, 96),
  line_axis_margin_top_px: px(16, 64),
  line_width_px: upTo(5),
  scatter_height_px: px(160, 400),
  scatter_margin_left_px: px(32, 96),
  scatter_margin_right_px: px(16, 64),
  scatter_margin_top_px: px(24, 64),
  scatter_margin_bottom_px: px(32, 96),
  bubble_max_radius_share: z.number().gt(0).lt(0.5),
  line_series_dash_arrays: z.array(DashArray).length(8)
    .refine((arrays) => new Set(arrays).size === arrays.length, "line_series_dash_arrays must be distinct"),
});

export const ChartSchema = z.strictObject({
  height_px: px(120, 520),
  width_px: px(240, 2000),
  hover_readout: z.boolean(),
  readout_max_share: upTo(1),
  palette: z.enum(["categorical", "spectral", "piyg", "sequential"]),
  tick_density: px(3, 12),
  sparkline_height_px: px(16, 96),
  story_geometry: StoryGeometry,
});

const StoryFills = z.strictObject({ measure: Hex, above_zero: Hex, below_zero: Hex }).superRefine((fills, ctx) => {
  if (fills.above_zero === fills.below_zero) reject(ctx, "above_zero and below_zero must use different fills", ["below_zero"]);
});
export const StoryComparisonColoursSchema = z.strictObject({ light: StoryFills, dark: StoryFills });

export const IconsSchema = z.strictObject({
  size_px: px(12, 32),
  stroke_px: z.number().min(0.5).max(3),
  tint_mode: z.enum(["semantic", "mono"]),
  topic_icons_enabled: z.boolean(),
});

export const MotionSchema = z.strictObject({
  enabled: z.boolean(),
  duration_fast_ms: px(0, 400),
  duration_base_ms: px(0, 600),
}).refine((motion) => motion.duration_fast_ms <= motion.duration_base_ms, {
  path: ["duration_fast_ms"], message: "duration_fast_ms must not exceed duration_base_ms",
});
