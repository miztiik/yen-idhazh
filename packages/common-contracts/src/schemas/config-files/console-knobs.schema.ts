/** Which console knobs may the `console` block of either config file declare, and how must they agree? */
import { z } from "zod";
import { reject } from "../primitives";

const Count = z.int().min(1);
const Share = z.number().min(0).max(1);
const Percent = z.number().gt(0).max(100);
const FourCounts = z.tuple([Count, Count, Count, Count]);

const ExplorerExample = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  ledgers: z.array(z.string().min(1)).min(1),
  days: Count,
  sql: z.string().min(1),
});

export const ConsoleKnobs = {
  tile_min_px: z.int().min(6),
  default_window_days: Count,
  window_presets: z.array(z.int()).min(2),
  today_anchor: z.enum(["right", "centre"]),
  show_panel_query: z.boolean(),
  completeness_grace_days: Count,
  min_window_days: Count,
  max_window_days: Count,
  min_attempts_for_rate: Count,
  faithfulness_axis_step: z.int().min(1).max(25),
  faithfulness_axis_floor_max: z.int().min(10).max(95),
  chart_height: z.int().min(120),
  chart_width: z.int().min(240),
  shimmer_after_ms: z.int().min(0).max(5000),
  failure_list_max: Count,
  source_rows: Count,
  feed_rows: Count,
  timeline_bars: Count,
  chart_rule_days: Count,
  chart_minutes_target: z.number().gt(0),
  chart_coverage_pct: Percent,
  fleet_min_rows: Count,
  fleet_top_kinds: z.int().min(1).max(6),
  bandwidth_min_kinds: z.int().min(2),
  machine_colour_stops: z.int().min(1).max(7),
  machine_colour_floor_share: z.number().gt(0).lt(1),
  absent_hatch_degrees: z.int().min(0).lt(180),
  fleet_dot_max_px: z.int().min(2).max(24),
  processor_lost_pct_marked: Percent,
  processor_lost_pct_named: Percent,
  model_disk_reads_marked: Count,
  model_disk_reads_named: Count,
  context_high_percentile: z.number().gt(0).lt(100),
  context_cut_off_reason: z.string().min(1),
  explorer_chrome: z.enum(["console", "workbench"]),
  explorer_row_page: Count,
  explorer_max_rows: Count,
  explorer_max_files: Count,
  explorer_max_fetch_bytes: Count,
  explorer_query_max_chars: Count,
  explorer_link_max_bytes: Count,
  explorer_reach_days: Count,
  explorer_chart_min_rows: Count,
  explorer_rank_max: Count,
  explorer_saved_max: Count,
  explorer_history_max: Count,
  explorer_save_name_max_chars: Count,
  explorer_series_floor_share: Share,
  explorer_readout_lines: FourCounts,
  explorer_role_slots_per_line: FourCounts,
  explorer_chart_note_lines: FourCounts,
  explorer_notice_ms: z.int().min(0),
  explorer_editor_lines_shown: z.tuple([Count, Count]),
  explorer_strip_shown: z.tuple([z.int().min(0), z.int().min(0)]),
  explorer_cell_max_ch: Count,
  explorer_bar_spread_share: Share,
  explorer_counter_from_share: Share,
  explorer_examples: z.array(ExplorerExample),
};

/** What a knob a partial block leaves out reads as, for the rules below. */
export const CONSOLE_RULE_DEFAULTS = {
  min_window_days: 1,
  default_window_days: 14,
  max_window_days: 366,
  window_presets: [1, 7, 14, 30, 90],
  chart_rule_days: 14,
  processor_lost_pct_marked: 1,
  processor_lost_pct_named: 10,
  model_disk_reads_marked: 1,
  model_disk_reads_named: 1,
  explorer_strip_shown: [0, 6] as [number, number],
};

export function checkConsoleKnobs(knobs: typeof CONSOLE_RULE_DEFAULTS, ctx: z.RefinementCtx): void {
  const { min_window_days: least, default_window_days: opening, max_window_days: most } = knobs;
  const presets = knobs.window_presets;
  if (least > opening) reject(ctx, "min_window_days must not exceed default_window_days", ["min_window_days"]);
  if (opening > most) reject(ctx, "default_window_days must not exceed max_window_days", ["default_window_days"]);
  if (presets.some((days, index) => index > 0 && days <= presets[index - 1]!)) {
    reject(ctx, "window_presets must be ascending and distinct", ["window_presets"]);
  }
  if (!presets.includes(opening)) {
    reject(ctx, "default_window_days must be one of window_presets", ["default_window_days"]);
  }
  if (presets.some((days) => days < least || days > most)) {
    reject(ctx, "window_presets must lie between min_window_days and max_window_days", ["window_presets"]);
  }
  if (Math.max(...presets) < knobs.chart_rule_days) {
    reject(ctx, "window_presets must offer a span of at least chart_rule_days", ["window_presets"]);
  }
  for (const signal of ["processor_lost_pct", "model_disk_reads"] as const) {
    if (knobs[`${signal}_marked`] > knobs[`${signal}_named`]) {
      reject(ctx, `${signal}_marked must not exceed ${signal}_named`, [`${signal}_marked`]);
    }
  }
  const [from, to] = knobs.explorer_strip_shown;
  if (from > to) reject(ctx, "explorer_strip_shown must be ascending", ["explorer_strip_shown"]);
}

/** Every page opens the archive on a span its one list of presets offers. */
export function checkArchiveWindow(
  days: number, presets: readonly number[], ctx: z.RefinementCtx, path: PropertyKey[],
): void {
  if (!presets.includes(days)) reject(ctx, "archive_window_days must be one of console.window_presets", path);
}
