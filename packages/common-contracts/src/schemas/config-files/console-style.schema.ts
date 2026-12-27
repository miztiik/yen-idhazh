/** Which colours, type, spacing and shadows may config/appearance.json give the operator console? */
import { z } from "zod";

const Hex = z.string().regex(/^#[0-9a-f]{6}$/);
const distinctColours = (count: number) => z.array(Hex).length(count)
  .refine((colours) => new Set(colours).size === count, `${count} distinct colours`);

const PAINT_ROLES = [
  "canvas", "inset", "surface", "raised", "text", "text_secondary", "text_tertiary", "rule", "rule_strong", "accent",
  "accent_hover", "on_accent", "focus", "selected", "chart_axis", "chart_grid", "chart_measure", "chart_published",
  "chart_type_proposed", "chart_stage_extract", "chart_failure_fetch", "chart_failure_extract", "chart_run_planned",
  "chart_run_published", "chart_run_failed", "chart_run_share", "chart_run_warning", "chart_parked_wait",
  "chart_hardware_read", "chart_hardware_written", "chart_timing_faster", "chart_timing_slower", "chart_thermal_ice",
  "chart_thermal_blue", "chart_thermal_violet", "chart_thermal_yellow", "chart_context_limit", "judge_draw_lower",
  "judge_draw_middle", "judge_draw_upper", "judge_baseline_brier", "judge_psi_quiet", "judge_psi_moderate",
  "judge_psi_significant", "judge_unclear", "judge_split", "judge_entropy_low", "judge_entropy_middle",
  "judge_entropy_high", "operation_written", "operation_partial",
  "operation_deferred", "operation_limit", "operation_failed", "operation_no_run", "chart_crosshair",
  "headline_delta_good", "headline_delta_bad",
] as const;

const Colours = z.strictObject({
  ...(Object.fromEntries(PAINT_ROLES.map((role) => [role, Hex])) as Record<(typeof PAINT_ROLES)[number], typeof Hex>),
  categorical: distinctColours(8),
  chart_input_cut_feeds: distinctColours(5),
  chart_segment_fills: distinctColours(5),
});

const Face = z.enum(["inter", "system-sans", "system-mono", "system-serif"]);
const TypeRole = z.strictObject({
  size_rem: z.number().min(0.75).max(4),
  leading_rem: z.number().min(0.75).max(8),
  weight: z.int().min(100).max(900),
  tracking_em: z.number().min(-0.1).max(0.2),
}).refine(
  (role) => role.size_rem <= role.leading_rem && role.leading_rem <= 2 * role.size_rem,
  "leading_rem must be between size_rem and twice size_rem",
);

const Space = z.number().min(0).max(4);
const Radius = z.number().min(0).max(2);
const Shadow = z.strictObject({
  y_px: z.number().min(0).max(16), blur_px: z.number().min(0).max(32), alpha: z.number().min(0).max(0.6),
});
const Elevation = z.strictObject({ panel: Shadow, floating: Shadow });
const Stroke = z.number().min(0.5).max(2);

export const ConsoleStyleSchema = z.strictObject({
  colors: z.strictObject({ light: Colours, dark: Colours }),
  // Keyed by an exact L3 capacity in bytes, as the hardware reports it.
  hardware_l3: z.record(z.string().regex(/^[1-9][0-9]{0,14}$/), z.strictObject({ light: Hex, dark: Hex })),
  typography: z.strictObject({
    ui_face: Face, heading_face: Face, data_face: Face, chart_title_face: Face, chart_description_face: Face,
    small: TypeRole, body: TypeRole, control: TypeRole, subpanel_title: TypeRole, panel_title: TypeRole,
    group_title: TypeRole, page_title: TypeRole, value: TypeRole, chart_title: TypeRole, chart_description: TypeRole,
  }),
  layout: z.strictObject({
    rail_width_rem: z.number().min(8).max(18),
    rail_collapsed_width_rem: z.number().min(2.75).max(5),
    header_min_height_rem: z.number().min(3).max(5),
    rail_padding_rem: Space,
    rail_gap_rem: Space,
    content_gap_rem: Space,
    control_min_height_rem: z.number().min(2.75).max(4),
    control_padding_inline_rem: Space,
    control_padding_block_rem: Space,
    control_gap_rem: Space,
    panel_action_rem: z.number().min(1.5).max(3),
    panel_action_phone_rem: z.number().min(1.5).max(3),
    panel_padding_rem: Space,
    panel_gap_rem: Space,
    group_gap_rem: Space,
    columns_wide: z.int().min(1).max(2),
  }),
  radii: z.strictObject({ control_rem: Radius, panel_rem: Radius }),
  elevation: z.strictObject({ light: Elevation, dark: Elevation }),
  chart: z.strictObject({
    axis_width_px: Stroke,
    grid_width_px: Stroke,
    line_width_px: z.number().min(0.5).max(4),
    grid_opacity: z.number().gt(0).max(1),
    grid_dash_px: z.array(z.number().min(0.5).max(16)).length(2).nullable(),
    linecap: z.enum(["butt", "round", "square"]),
  }),
});
