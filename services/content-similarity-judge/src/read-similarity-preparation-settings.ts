/** Read and validate only the committed settings that change similarity preparation. */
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

const Judge = z.object({
  version: UtcDay,
  draw: DrawKnobs,
  thresholds: z.object({
    lower_start: Score, upper_start: Score, lower_share_level: Share, upper_share_level: Share,
  }).refine(rules => rules.lower_start < rules.upper_start && rules.lower_share_level < rules.upper_share_level),
  diagnostics: z.object({ score_bins: z.int().min(2).max(MAX_SCORE_BINS).default(40) }).default({ score_bins: 40 }),
});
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

export async function readSimilarityPreparationSettings(configRoot: string) {
  const readJson = async (path: string): Promise<unknown> => JSON.parse(decodeUtf8(await readCouncilFile(configRoot, path)));
  const [judgeRaw, canariesRaw, appRaw] = await Promise.all([
    readJson(JUDGE_FILE), readJson(CANARY_FILE), readJson("idhazh.json"),
  ]);
  const judge = Judge.parse(judgeRaw);
  const canaries = Canaries.parse(canariesRaw);
  const assemble = z.object({ assemble: Assemble }).parse(appRaw).assemble;
  const today = new Date().toISOString().slice(0, 10);
  if (judge.version > today || canaries.version > today) throw new Error("Similarity configuration revision is in the future");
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
