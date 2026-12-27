/** Which config/idhazh.json knobs govern how a run summarizes an article and scores the summary? */
import { z } from "zod";
import { RelPathSchema, SlugSchema, reject } from "../primitives";

const Count = z.int().min(1);
const Share = z.number().min(0).max(1);
/** A task's instruction file stays under the selected config's own prompts folder. */
const PromptFile = RelPathSchema.refine(
  (path) => path.startsWith("prompts/") && path.endsWith(".txt"), "a prompt is a .txt file under prompts/",
);

export const SummarizeKnobsSchema = z.strictObject({
  max_prompt_tokens: Count,
  min_summary_chars: z.int().min(0),
  max_verbatim_words: Count,
  max_title_words: Count,
  summary_share_of_source: z.number().gt(0).max(1),
  summary_words_ceiling: Count,
  words_per_paragraph: Count,
  min_sentences_per_paragraph: z.int().min(2),
  max_sentences_per_paragraph: z.int().min(2),
}).superRefine((summarize, ctx) => {
  if (summarize.max_sentences_per_paragraph < summarize.min_sentences_per_paragraph) {
    reject(ctx, "max_sentences_per_paragraph must be at least min_sentences_per_paragraph",
      ["max_sentences_per_paragraph"]);
  }
});

export const PromptFilesSchema = z.strictObject({
  write_digest_summary: PromptFile,
  request_summary_length: PromptFile,
  plan_visual: PromptFile,
  summarize_article: PromptFile,
  compare_articles: PromptFile,
  classify_digest_editorial: PromptFile,
});

export const EvaluationKnobsSchema = z.strictObject({
  chunk_words: Count,
  chunk_overlap_words: z.int().min(0),
  max_window_response_bytes: Count,
  band_high_min: Share,
  band_medium_min: Share,
  spot_checks_per_week: z.int().min(0),
  labellers: z.array(SlugSchema),
  label_draw_per_decile: Count,
  label_min_run_days: Count,
}).superRefine((evaluation, ctx) => {
  if (evaluation.band_medium_min >= evaluation.band_high_min) {
    reject(ctx, "band_medium_min must sit below band_high_min", ["band_medium_min"]);
  }
  // The chunker steps chunk_words minus the overlap, so a step of zero never finishes a long article.
  if (evaluation.chunk_overlap_words >= evaluation.chunk_words) {
    reject(ctx, "chunk_overlap_words must sit below chunk_words", ["chunk_overlap_words"]);
  }
});

export const ReferenceDatasetKnobsSchema = z.strictObject({
  rows_per_split_min: Count,
  domains_per_split_min: Count,
  rows_per_domain_max: Count,
  article_words_min: Count,
  request_delay_seconds: z.number().min(0),
});

export const SimilarityKnobsSchema = z.strictObject({ holdout_reach_days: Count });
