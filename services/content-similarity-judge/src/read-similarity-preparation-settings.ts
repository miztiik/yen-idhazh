/** Read the named settings that control the similarity draw and its nightly review. */
import { SelectedModelSchema, SlugSchema } from "@idhazh/common-contracts";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { BUCKETS, MAX_SCORE_BINS, Score, UtcDay } from "./declare-similarity-preparation";
import { decodeUtf8, readSimilaritySystemPrompt, SimilarityAppSchema, SimilarityJudgeSchema } from "./read-similarity-config";
import { similarityBoundedReading, similarityReadingStamp } from "./derive-similarity-reading";

export const JUDGE_FILE = "judges/content-similarity-judge.json";
export const CANARY_FILE = "judges/content-similarity-canaries.json";
export const GRID_NOISE = 1e-9;
const PositiveCount = z.int().positive();
const UnitPositive = z.number().gt(0).max(1);
const Share = z.number().gt(0).lt(1);
const Positive = z.number().positive();
const DrawKnobs = z.object({
  pair_budget: PositiveCount,
  slice_width: UnitPositive,
  thin_band_half_width: UnitPositive,
  coarse_slice_width: UnitPositive,
  bucket_weights: z.record(z.enum(BUCKETS), PositiveCount),
  lower_slice_edge_ratio: UnitPositive.nullable().default(null),
  upper_slice_edge_ratio: UnitPositive.nullable().default(null),
  slice_overflow_factor: z.number().min(1).default(1),
  min_pairs_per_slice: PositiveCount.default(1),
  thresholds_lookback_days: PositiveCount,
}).refine(draw => [1, draw.thin_band_half_width, draw.coarse_slice_width].every(width => {
  const ticks = width / draw.slice_width;
  return ticks >= 1 - GRID_NOISE && Number.isSafeInteger(Math.round(ticks)) && Math.abs(ticks - Math.round(ticks)) <= GRID_NOISE;
}), "Similarity widths must be whole thin slices");
export type DrawKnobs = z.infer<typeof DrawKnobs>;

const BoundStarts = z.object({
  lower_start: Score, upper_start: Score, lower_share_level: Share, upper_share_level: Share,
}).refine(rules => rules.lower_start < rules.upper_start && rules.lower_share_level < rules.upper_share_level);
const ScoreBins = z.int().min(2).max(MAX_SCORE_BINS).default(40);
const Judge = z.object({
  version: UtcDay,
  draw: DrawKnobs,
  thresholds: BoundStarts,
  diagnostics: z.object({ score_bins: ScoreBins }).default({ score_bins: 40 }),
});
export const MAX_FIT_PAIRS = 1050;
export const MAX_SCORE_BASELINE_DAYS = 90;
export const ProbabilityBins = z.int().min(2).max(50);
const ReviewDiagnostics = z.object({
  cutoff: Score.default(0.87),
  score_bins: ScoreBins,
  score_baseline_days: z.int().min(1).max(MAX_SCORE_BASELINE_DAYS).default(7),
  score_baseline_lookback_days: z.int().min(1).max(MAX_SCORE_BASELINE_DAYS).default(28),
  score_psi_share_floor: Positive.default(1e-6),
  probability_bins: ProbabilityBins.default(10),
  fit_pair_limit: z.int().min(1).max(MAX_FIT_PAIRS).default(MAX_FIT_PAIRS),
}).refine(rules => rules.score_baseline_days <= rules.score_baseline_lookback_days
  && rules.score_psi_share_floor < 1 / rules.score_bins);
const ReviewThresholds = BoundStarts.safeExtend({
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
export type ReviewThresholdKnobs = z.infer<typeof ReviewThresholds>;
export type ReviewDiagnosticKnobs = z.infer<typeof ReviewDiagnostics>;
export const maxEvidenceDays = (rules: ReviewThresholdKnobs) => rules.max_window_nights ?? rules.window_nights;
const ReviewJudge = Judge.extend({
  thresholds: ReviewThresholds,
  diagnostics: ReviewDiagnostics.prefault({}),
  flush_every_pairs: PositiveCount,
  judge_temperature: z.number().min(0).max(2),
  bounded_thinking: SimilarityJudgeSchema.shape.bounded_thinking.nullable().default(null),
  request_timeout_minutes: Positive.nullable().default(null),
}).refine(({ draw, thresholds: rules, bounded_thinking, judge_temperature }) => {
  const perUnit = Math.round(1 / draw.slice_width), halfTicks = Math.round(draw.thin_band_half_width / draw.slice_width);
  const low = (score: number) => Math.floor(score * perUnit + GRID_NOISE);
  const high = (score: number) => Math.ceil(score * perUnit - GRID_NOISE);
  return (bounded_thinking === null || judge_temperature === 0)
    && low(rules.lower_start) > -perUnit && high(rules.upper_start) < perUnit
    && high(rules.upper_start) - low(rules.lower_start) >= 2 * halfTicks
    && low(rules.lowest_lower_threshold) > -perUnit && high(rules.highest_upper_threshold) < perUnit
    && rules.smallest_gap * perUnit + GRID_NOISE >= 2 * halfTicks
    && rules.lower_start >= rules.lowest_lower_threshold && rules.upper_start <= rules.highest_upper_threshold
    && rules.upper_start - rules.lower_start + GRID_NOISE >= rules.smallest_gap;
});
export type ReviewJudgeKnobs = z.infer<typeof ReviewJudge>;
const ReadingSettings = z.object({
  models_file: SelectedModelSchema.shape.models_file,
  judge_temperature: z.number().min(0).max(2),
  bounded_thinking: SimilarityJudgeSchema.shape.bounded_thinking.nullable().default(null),
});
export type ThresholdKnobs = z.infer<typeof Judge>["thresholds"];
const CanarySide = z.strictObject({
  summary: z.string().regex(/^[\x21-\x7e]+(?: [\x21-\x7e]+)*(?:\n\n[\x21-\x7e]+(?: [\x21-\x7e]+)*)*$/)
    .refine(text => !text.endsWith("\n")),
  date: UtcDay.nullable().default(null),
  item_id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*-(?:[0-9]{2,}|[0-9a-hjkmnp-tv-z]{16})$/).nullable().default(null),
}).refine(side => (side.date === null) === (side.item_id === null));
const answers = { same: "YES", different: "NO", unclear: "UNCLEAR" } as const;
const ReviewNote = z.string().regex(/^[\x20-\x7e]+$/).nullish();
const Canary = z.strictObject({
  id: SlugSchema, kind: z.enum(["same", "different", "unclear"]), expected: z.enum(["YES", "NO", "UNCLEAR"]),
  date: UtcDay.nullish(), origin: z.enum(["published", "synthetic"]).nullish(),
  labelled_by: z.enum(["agent", "person"]).nullish(), failure_mode: ReviewNote, basis: ReviewNote,
  left: CanarySide, right: CanarySide,
}).refine(pair => pair.expected === answers[pair.kind] && (pair.origin == null
  || (pair.origin === "synthetic") === pair.id.startsWith("synthetic-")
  && [pair.left, pair.right].every(side => (side.item_id !== null) === (pair.origin === "published"))));
const Canaries = z.strictObject({ version: UtcDay, pairs: z.array(Canary).min(3).max(12) })
  .refine(config => new Set(config.pairs.map(pair => pair.id)).size === config.pairs.length
    && new Set(config.pairs.map(pair => pair.kind)).size === Object.keys(answers).length);
const Assemble = z.object({
  same_story_window_hours: z.number().nonnegative().default(36),
  group_identical_titles: z.boolean().default(true),
  same_story: z.object({ floor_min: Score.min(0).default(0.85), cosine_weight: z.literal(1).default(1) })
    .default({ floor_min: 0.85, cosine_weight: 1 }),
});
export type AssembleKnobs = z.infer<typeof Assemble>;

async function namedConfig(configRoot: string, path: string): Promise<unknown> {
  return JSON.parse(decodeUtf8(await readCouncilFile(configRoot, path)));
}
function checkVersions(...versions: string[]) {
  const today = new Date().toISOString().slice(0, 10);
  if (versions.some(version => version > today)) throw new Error("Similarity configuration revision is in the future");
}

export async function readSimilarityReviewSettings(configRoot: string) {
  const judge = ReviewJudge.parse(await namedConfig(configRoot, JUDGE_FILE));
  checkVersions(judge.version);
  return {
    judge,
    async readCanaries() {
      const canaries = Canaries.parse(await namedConfig(configRoot, CANARY_FILE));
      checkVersions(canaries.version);
      return canaries;
    },
  };
}

export async function readSimilarityPreparationSettings(configRoot: string) {
  const readJson = (path: string) => namedConfig(configRoot, path);
  const [judgeRaw, canariesRaw, appRaw] = await Promise.all([
    readJson(JUDGE_FILE), readJson(CANARY_FILE), readJson("idhazh.json"),
  ]);
  const judge = Judge.parse(judgeRaw);
  const canaries = Canaries.parse(canariesRaw);
  const assemble = z.object({ assemble: Assemble }).parse(appRaw).assemble;
  checkVersions(judge.version, canaries.version);
  return {
    judge, canaries, assemble,
    async readJudgeStamp() {
      const reading = ReadingSettings.parse(judgeRaw);
      const { compare_articles } = z.object({ prompt_files: SimilarityAppSchema.shape.prompt_files }).parse(appRaw).prompt_files;
      const [system, preset] = await Promise.all([
        readSimilaritySystemPrompt(configRoot, compare_articles), readJson(reading.models_file),
      ]);
      const model = GuardrailsModelFileSchema.parse(preset).summarizer;
      const grammar = reading.bounded_thinking === null ? undefined
        : similarityBoundedReading(model, reading.bounded_thinking).envelope.grammar;
      return similarityReadingStamp(system, model.id, reading.judge_temperature, grammar);
    },
  };
}
