/** The judge's settings, shared by preparation, shard execution and nightly review. */
import { ReasoningSettingSchema } from "../declare-reasoning-setting";
import type { ReasoningSetting } from "../declare-reasoning-setting";
import { SelectedModelSchema } from "../schemas/council-worker.schema";
import { DrawKnobs, GRID_NOISE } from "../story-draw/declare-story-draw";
import { z } from "zod";
import { MAX_SCORE_BINS, Score, UtcDay } from "./preparation";
import { MAX_REASON_CHARS } from "./reasons";

const PositiveCount = z.int().positive();
const Positive = z.number().positive();
const Share = z.number().gt(0).lt(1);
export const MAX_FIT_PAIRS = 1050;
export const MAX_SCORE_BASELINE_DAYS = 90;
export const ProbabilityBins = z.int().min(2).max(50);
const ScoreBins = z.int().min(2).max(MAX_SCORE_BINS).default(40);
const BoundStarts = z.strictObject({
  lower_start: Score, upper_start: Score, lower_share_level: Share, upper_share_level: Share,
}).refine(rules => rules.lower_start < rules.upper_start && rules.lower_share_level < rules.upper_share_level);
export const ReviewThresholds = BoundStarts.safeExtend({
  window_nights: PositiveCount,
  max_window_nights: PositiveCount.nullable().default(null),
  near_threshold_width: Positive,
  minimum_usable_pairs: PositiveCount,
  ignore_range: Positive,
  nights_running_required: PositiveCount,
  widening_step: Positive,
  narrowing_step: Positive,
  far_gap: Positive,
  far_gap_step: Positive,
  lowest_lower_threshold: Score,
  highest_upper_threshold: Score,
  smallest_gap: Positive,
  pull_start_steepness: Positive,
  pull_spread: Positive,
  pull_window_nights: PositiveCount,
  pull_minimum_nights: PositiveCount,
}).refine(rules => (rules.max_window_nights ?? rules.window_nights) >= rules.window_nights
  && rules.pull_minimum_nights <= rules.pull_window_nights
  && rules.far_gap > rules.ignore_range
  && rules.far_gap_step >= Math.max(rules.widening_step, rules.narrowing_step));
export const ReviewDiagnostics = z.strictObject({
  cutoff: Score.default(0.87),
  score_bins: ScoreBins,
  score_baseline_days: z.int().min(1).max(MAX_SCORE_BASELINE_DAYS).default(7),
  score_baseline_lookback_days: z.int().min(1).max(MAX_SCORE_BASELINE_DAYS).default(28),
  score_psi_share_floor: Positive.default(1e-6),
  probability_bins: ProbabilityBins.default(10),
  fit_pair_limit: z.int().min(1).max(MAX_FIT_PAIRS).default(MAX_FIT_PAIRS),
}).refine(rules => rules.score_baseline_days <= rules.score_baseline_lookback_days
  && rules.score_psi_share_floor < 1 / rules.score_bins);

export const ExplanationSettings = z.strictObject({
  enabled: z.boolean().default(false),
  max_chars: z.int().min(1).max(MAX_REASON_CHARS).default(140),
});
export type ExplanationKnobs = z.infer<typeof ExplanationSettings>;

/**
 * The cap on thinking when `reasoning` is `on` with `budget_tokens`, which is what bounded means here; null for any
 * other setting.
 */
export const boundedReasoningBudget = (reasoning: ReasoningSetting): number | null =>
  reasoning.mode === "on" ? reasoning.budget_tokens ?? null : null;

const promptFile = (name: string) => z.string().regex(/^prompts(?:\/[a-z0-9][a-z0-9-]*)+\.txt$/)
  .default(`prompts/judge-topic-tree/${name}.txt`);

/** How the judge answers the topic tree's questions after its pairs. */
export const TreeCaseSettings = z.strictObject({
  /** The most drawn cases one night judges, planted ones not counted; 0 switches tree judging off. */
  nightly_limit: z.int().nonnegative().default(215),
  /** UTC days of drawn cases a night may still judge, its own day included. */
  lookback_days: z.int().min(1).max(31).default(7),
  reasoning_budget_tokens: z.int().nonnegative().default(128),
  /** A block question weighs every pair among its reports, so it thinks longer. */
  block_reasoning_budget_tokens: z.int().nonnegative().default(256),
  /** 1 turns the preset's repetition penalty off, which would punish repeating a number or a group label. */
  repeat_penalty: z.number().positive().default(1),
  prompt_files: z.strictObject({
    same_occurrence: promptFile("same-occurrence"),
    event_join: promptFile("event-join"),
    odd_story: promptFile("odd-story"),
    odd_event: promptFile("odd-event"),
    duplicate_topic: promptFile("duplicate-topic"),
    block_grouping: promptFile("block-grouping"),
    name_coverage: promptFile("name-coverage"),
    relation: promptFile("relation"),
    pill_check: promptFile("pill-check"),
    fact_check: promptFile("fact-check"),
  }).prefault({}),
});
export type TreeCaseKnobs = z.infer<typeof TreeCaseSettings>;

export const SimilarityJudgeSchema = z.strictObject({
  version: UtcDay,
  lifecycle_status: z.enum(["active", "paused"]),
  runs_model: z.literal(true),
  models_file: SelectedModelSchema.shape.models_file,
  server_overrides: SelectedModelSchema.shape.server_overrides,
  thresholds: ReviewThresholds,
  diagnostics: ReviewDiagnostics.prefault({}),
  flush_every_pairs: PositiveCount,
  judge_temperature: z.number().min(0).max(2),
  reasoning: ReasoningSettingSchema.default({ mode: "off" }),
  explanation: ExplanationSettings.prefault({}),
  request_timeout_minutes: Positive.nullable().default(null),
  tree_cases: TreeCaseSettings.prefault({}),
}, {
  error: issue => issue.code === "unrecognized_keys" && issue.keys.includes("bounded_thinking")
    ? "content-similarity-judge.bounded_thinking is now content-similarity-judge.reasoning"
    : undefined,
}).refine(row => boundedReasoningBudget(row.reasoning) === null || row.judge_temperature === 0).meta({
  $id: "content-similarity-judge.schema.json",
});

/** Recipe-owned draw rules are joined only after the judge file has been checked. */
export const ReviewJudgeSchema = SimilarityJudgeSchema.safeExtend({ draw: DrawKnobs.strip() })
  .refine(({ draw, thresholds: rules }) => {
    const perUnit = Math.round(1 / draw.slice_width), halfTicks = Math.round(draw.thin_band_half_width / draw.slice_width);
    const low = (score: number) => Math.floor(score * perUnit + GRID_NOISE);
    const high = (score: number) => Math.ceil(score * perUnit - GRID_NOISE);
    return low(rules.lower_start) > -perUnit && high(rules.upper_start) < perUnit
      && high(rules.upper_start) - low(rules.lower_start) >= 2 * halfTicks
      && low(rules.lowest_lower_threshold) > -perUnit && high(rules.highest_upper_threshold) < perUnit
      && rules.smallest_gap * perUnit + GRID_NOISE >= 2 * halfTicks
      && rules.lower_start >= rules.lowest_lower_threshold && rules.upper_start <= rules.highest_upper_threshold
      && rules.upper_start - rules.lower_start + GRID_NOISE >= rules.smallest_gap;
  });
export type ReviewJudgeKnobs = z.infer<typeof ReviewJudgeSchema>;
export type ReviewThresholdKnobs = z.infer<typeof ReviewThresholds>;
export type ReviewDiagnosticKnobs = z.infer<typeof ReviewDiagnostics>;
export type ThresholdKnobs = Pick<ReviewThresholdKnobs,
  "lower_start" | "upper_start" | "lower_share_level" | "upper_share_level">;
export const maxEvidenceDays = (rules: ReviewThresholdKnobs) => rules.max_window_nights ?? rules.window_nights;
