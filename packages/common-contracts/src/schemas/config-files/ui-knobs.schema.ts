/** Which day-page knobs may config/idhazh.json `ui` and config/appearance.json `digest` declare? */
import { z } from "zod";
import { reject } from "../primitives";

const Count = z.int().min(1);
const Weight = z.number().min(0);
const Hours = z.int().min(1).max(24);

/** The reading page's top-story cards, their newsroom chart and timeline, and its Developing column. */
export const StoryBoardKnobs = {
  just_in_hours: Hours,
  unfolding_hours: Hours,
  growing_newsrooms: Count,
  fresh_hours: Hours,
  fresh_newsrooms: Count,
  developing_newsrooms: Count,
  developing_max: Count,
  developing_folded_shown: Count,
  chart_slot_hours: Hours.refine(hours => 24 % hours === 0, "chart_slot_hours must divide 24"),
  chart_column_max: z.int().min(2),
  timeline_rows_first: Count,
  earlier_max: z.int().min(0),
};

/** The knobs only config/idhazh.json writes: the pipeline reads them while it picks the leads. */
export const PipelineUiKnobs = {
  lead_multi_outlet_floor: z.int().min(2),
  lead_multi_outlet_weight: Weight,
  lead_multi_outlet_cap: Weight,
  lead_cluster_min_summary_words: z.int().min(0),
};

/** The knobs config/appearance.json writes; config/idhazh.json may still carry older copies. */
export const SurfaceUiKnobs = {
  sections: z.array(z.string()).min(1),
  theme_default: z.enum(["light", "dark"]),
  visual_side: z.enum(["above", "leading", "trailing"]),
  source_mark: z.boolean(),
  draw_same_story: z.boolean(),
  show_filter: z.boolean(),
  filter_min_chars: z.int().min(1).max(8),
  filter_settle_ms: z.int().min(0).max(2000),
  items_per_topic: Count,
  leading_stories: Count,
  leading_per_desk: Count,
  leading_min: Count,
  story_board: z.strictObject(StoryBoardKnobs),
  lead_cluster_floor: z.int().min(2),
  lead_shared_subject_weight: Weight,
  lead_max_yesterday: z.int().min(0),
  lead_rank_weight: Weight,
  lead_also_covered_weight: Weight,
  topic_pills_max: Count,
  pill_move_min: z.int().min(1).max(3),
  desk_thin_max: Count,
  shell_seed_items: Count,
  payload_slow_ms: z.int().min(250).max(30_000),
  repo_url: z.string().min(1),
  site_title: z.string().min(1),
  tagline: z.string().min(1),
  read_mark_days: Count,
  archive_page_size: Count,
  archive_top_viewports: z.number().min(0.5).max(8),
  archive_recent_days: z.int().min(1).max(31),
  archive_window_days: Count,
  offline_version: Count,
  offline_retired_through: z.int().min(0),
  offline_days_kept: z.int().min(1).max(366),
  offline_bytes_kept: z.int().min(2_000_000).max(100_000_000),
};

/** What a knob a partial block leaves out reads as, for the rules below. */
export const UI_RULE_DEFAULTS = { leading_stories: 5, leading_per_desk: 2, leading_min: 3, archive_window_days: 30 };

export function checkLeadingBlock(
  knobs: { leading_stories: number; leading_per_desk: number; leading_min: number },
  ctx: z.RefinementCtx,
): void {
  for (const knob of ["leading_min", "leading_per_desk"] as const) {
    if (knobs[knob] > knobs.leading_stories) reject(ctx, `${knob} cannot exceed leading_stories`, [knob]);
  }
}
