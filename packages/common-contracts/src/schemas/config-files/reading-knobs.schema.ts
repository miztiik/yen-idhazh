/** Which config/idhazh.json knobs govern what a run reads from the web and keeps of each article? */
import { z } from "zod";
import { ItemHealthFailureCodeSchema } from "../item-health-failure.schema";
import { reject } from "../primitives";

const Count = z.int().min(1);
const Share = z.number().min(0).max(1);
const PositiveShare = z.number().gt(0).max(1);

export const RunKnobsSchema = z.strictObject({
  shard_timeout_minutes: Count,
  shard_wrap_up_minutes: z.int().min(0),
  success_floor_pct: z.int().min(0).max(100),
});

export const CollectKnobsSchema = z.strictObject({
  availability_strikes_before_rest: Count,
  source_yield_min_complete_days: Count,
  source_yield_alarm_point: PositiveShare,
  source_yield_alarm_min_decisions: Count,
  source_quality_dwell_days: Count,
  source_quality_auto_retire: z.boolean(),
  settled_failure_codes: z.array(ItemHealthFailureCodeSchema),
  reliability_window_days: z.int().min(30),
  reliability_floor: PositiveShare,
  max_future_hours: z.number().min(0),
  seen_window_days: Count,
  published_window_days: z.int(),
}).superRefine((collect, ctx) => {
  // Equal would forget an address the same day the first-sighting store does, and publish it again.
  if (collect.published_window_days !== -1 && collect.published_window_days <= collect.seen_window_days) {
    reject(ctx, `published_window_days must be -1 or longer than collect.seen_window_days, which is ${collect.seen_window_days}`,
      ["published_window_days"]);
  }
});

export const ExtractKnobsSchema = z.strictObject({
  truncation_cap_tokens: z.int().min(256),
  min_source_words: Count,
  prose_sentence_min: Count,
  prose_sentence_words_min: Count,
  prose_line_count_min: Count,
  prose_line_ratio_min: Share,
  reject_not_prose: z.boolean(),
  reject_too_short: z.boolean(),
  reject_boilerplate: z.boolean(),
  boilerplate_ratio_max: PositiveShare,
  corroboration_ratio_max: z.number().gt(1),
  corroboration_min_words: Count,
  reject_contaminated: z.boolean(),
  paywall_markers: z.array(z.string()).min(1),
  max_body_bytes: z.int().min(1024),
  max_retries: z.int().min(0),
  backoff_initial_seconds: z.number().min(0),
  backoff_multiplier: z.number().min(1),
  request_timeout_seconds: z.number().gt(0),
  user_agent: z.string(),
});

export const ElementsKnobsSchema = z.strictObject({
  max_per_article: Count,
  label_kinds: z.record(z.string(), z.enum(["entity", "place", "not_quantity"])),
});
