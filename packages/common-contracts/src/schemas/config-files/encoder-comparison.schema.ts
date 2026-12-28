/** Which encoders, and which settings, may config/encoder-comparison.json compare? */
import { z } from "zod";
import { DateStampSchema, SlugSchema, reject } from "../primitives";

export const ENCODER_COMPARISON_CHECK_VERSION = "2026-12-26";

const Count = z.int().min(1);
const Whole = z.int().min(0);
const Share = z.number().min(0).max(1);
const Text = z.string().min(1);

// The slug is a filename, a matrix value and a reading's identity at once, so it takes no dot.
const Encoder = z.strictObject({
  slug: SlugSchema,
  model_id: Text,
  prefix: z.string(),
  parameters_millions: Whole,
  why: Text,
  model_options: z.record(z.string(), z.json()).optional(),
  encode_options: z.record(z.string(), z.json()).optional(),
});

export const EncoderComparisonSchema = z.strictObject({
  version: DateStampSchema,
  corpus: z.strictObject({ published_articles: Count, articles_a_batch: Count, batch_session_minutes: Count }),
  pair_build: z.strictObject({
    title_overlap_floor: Share,
    sensitivity_floors: z.array(Share),
    ambiguous_floor: Share,
    seed: z.int(),
    next_day_window: Whole,
    min_title_words: Count,
    max_pairs_a_side: Count,
    max_ambiguous_pairs: Count,
    max_related_pairs: Count,
  }),
  encode: z.strictObject({
    batch_size: Count,
    max_sequence_length: Count,
    // Zero lets the runtime choose.
    threads: Whole,
    checkpoint_every_articles: Count,
  }),
  judgment_evaluation: z.strictObject({
    expected_judgments: Count,
    calibration_fraction: z.number().gt(0).lt(1),
    split_seed: z.int(),
    precision_target: Share,
    bootstrap_rounds: Count,
    bootstrap_seed: z.int(),
    interval_level: z.number().gt(0).lt(1),
    minimum_valid_draws: Count,
    reference: SlugSchema,
  }),
  judgment_vectors: z.array(z.strictObject({ slug: SlugSchema, file: Text, run_id: Text, artifact: Text })),
  encoders: z.array(Encoder).min(1),
  set_aside: z.array(z.strictObject({ slug: SlugSchema, model_id: Text, parameters_millions: Whole, why_set_aside: Text })),
}).superRefine(({ encoders }, ctx) => {
  if (new Set(encoders.map((encoder) => encoder.slug)).size !== encoders.length) {
    reject(ctx, "encoder slugs must be distinct", ["encoders"]);
  }
}).meta({
  version: ENCODER_COMPARISON_CHECK_VERSION,
  readCompatibility: "Holds the committed config/encoder-comparison.json.",
  changelog: [{ version: ENCODER_COMPARISON_CHECK_VERSION, change: "Declare the comparison settings in TypeScript." }],
});
