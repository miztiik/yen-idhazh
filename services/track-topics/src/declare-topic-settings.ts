/** Which track-topics settings may config/track-topics.json declare? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { HotSettingsSchema } from "./declare-hot-settings";
import { MeasureIdSchema } from "./declare-topic-contracts";
import { TreeSettingsSchema } from "./declare-tree-settings";

const SETTINGS_VERSION = "2026-12-28" as const;
export const SETTINGS_FILE = "config/track-topics.json";

const positive = z.int().positive();
const ratio = z.number().min(0).max(1);
const relativePath = z.string().min(1).refine(path =>
  !path.startsWith("/") && !path.includes("\\") && !path.split("/").includes(".."), "Must be a repository-relative path");
const pattern = z.string().min(1).refine(source => {
  try {
    new RegExp(source, "gu");
    return true;
  } catch {
    return false;
  }
}, "Must be a regular expression with the u flag");
const hdbscan = { min_cluster_size: z.int().min(2), min_samples: positive };
/** The map checks config/topic-metrics.json does not collect; the registry holds every other target. */
export const MapOnlyMeasureSchema = MeasureIdSchema.extract(
  ["silhouette", "coherence_cv", "keyword_diversity", "label_faithfulness"]);

export const TrackTopicsSettingsSchema = z.strictObject({
  version: z.literal(SETTINGS_VERSION),
  changelog: z.array(z.strictObject({ version: z.iso.date(), change: z.string().min(1) })).min(1).max(5),
  window_days: positive.max(90),
  published_root: relativePath,
  encoder: z.strictObject({
    preset_file: relativePath,
    topic_prefix: z.string(),
    event_prefix: z.string(),
    batch_texts: positive,
    cache_dir: relativePath.refine(path => path.startsWith("backend/var/"), "Cache under backend/var"),
    cache_entries: z.int().nonnegative(),
  }),
  topics: z.strictObject({
    umap: z.strictObject({
      n_neighbors: z.int().min(2), n_components: positive, min_dist: ratio,
      metric: z.literal("cosine"), random_state: z.int().nonnegative(),
    }),
    hdbscan: z.strictObject({
      ...hdbscan, metric: z.literal("euclidean"), cluster_selection_method: z.enum(["eom", "leaf"]),
    }),
    sweep: z.array(z.strictObject(hdbscan)).max(12),
    vectorizer: z.strictObject({
      stop_words: z.literal("english"), ngram_min: positive, ngram_max: positive, min_df: positive,
      token_pattern: pattern,
    }),
    ctfidf: z.strictObject({ bm25_weighting: z.boolean(), reduce_frequent_words: z.boolean() }),
    keywords: z.strictObject({
      top_n: positive, candidates: positive, representative_docs: positive, mmr_diversity: ratio,
      sample_docs: positive, sample_seed: z.int().nonnegative(), topic_sentences: positive.max(5),
    }),
    assign_percentile: z.number().min(0).max(50),
    assign_floor: z.number().min(-1).max(1),
  }),
  events: z.strictObject({
    join_window_hours: z.number().positive(),
    link_similarity: ratio,
    anchored_similarity: ratio,
    anchored_shared: positive,
    /** Which reports are editions of one recurring series, never one event; null joins them as any others. */
    series: z.strictObject({
      /** Words or phrases that name a recurring series; only headlines naming one are editions of it. */
      series_words: z.array(z.string().regex(/^\p{Ll}+(?: \p{Ll}+)*$/u)).min(1),
      /** The fewest words two dated headlines of a series open with alike. */
      lead_words: positive,
      /** The share of words two headlines must have in common when each states new counts or readings. */
      headline_overlap: ratio,
      /** Words of a developing disaster, whose new figures tell the same event. */
      casualty_words: z.array(z.string().regex(/^\p{Ll}+$/u)),
    }).nullable(),
  }),
  tree: TreeSettingsSchema,
  hot: HotSettingsSchema,
  labels: z.strictObject({
    prompt_file: relativePath, max_topics: z.int().nonnegative(), keywords: positive, sentences: z.int().min(1).max(5),
    sentence_chars: positive.max(1000), max_tokens: positive, temperature: z.number().min(0),
    title_chars: positive, summary_chars: positive,
    /** The most words a name may hold. */
    name_words: positive,
    /** Story clusters of a topic that must use each word of its name. */
    word_support: positive,
    /** The share of story clusters the namer never reads, so the judge can test a name on them. */
    audit_share: z.number().min(0).max(0.5),
    /** Headlines the namer reads, and phrases from them offered to it. */
    headlines: positive, phrases: positive,
    /** Nearby topics shown as contrast, and headlines of each. */
    neighbours: z.int().nonnegative().max(10), neighbour_headlines: positive,
  }),
  digests: z.strictObject({
    prompt_file: relativePath, max_events: z.int().nonnegative(), max_reports: z.int().min(2).max(10),
    report_chars: positive, max_tokens: positive, temperature: z.number().min(0), faithfulness_floor: ratio,
    headline_chars: positive, summary_chars: positive, name_chars: positive, detail_chars: positive,
  }),
  /** Why and how of multi-report events. */
  explanations: z.strictObject({
    prompt_file: relativePath, max_events: z.int().nonnegative(), max_reports: z.int().min(2).max(10),
    report_chars: positive, max_tokens: positive, temperature: z.number().min(0), faithfulness_floor: ratio,
    answer_chars: positive.max(1000),
    /** A why or how repeating this many words of a report in a row is a copied sentence. */
    copied_words: z.int().min(2),
  }),
  briefing: z.strictObject({
    prompt_file: relativePath, events: z.int().min(1).max(12), event_chars: positive, max_tokens: positive,
    temperature: z.number().min(0), text_chars: positive, faithfulness_floor: ratio,
  }),
  quality: z.strictObject({
    targets: z.partialRecord(MapOnlyMeasureSchema, z.strictObject({
      at_least: z.number().finite().optional(), at_most: z.number().finite().optional(),
    })),
    near_copy_similarity: ratio,
    related_similarity: ratio,
  }),
  cadence: z.strictObject({
    fit_every_days: positive,
    drift_min_groups: positive,
    match_overlap: ratio,
    match_min_shared: positive,
    label_reuse_overlap: ratio,
  }),
  limits: z.strictObject({
    max_stories: positive, max_body_bytes: positive, max_response_bytes: positive,
    body_read_timeout_ms: positive, encode_timeout_ms: positive, fit_timeout_ms: positive,
  }),
}).refine(value => value.changelog[0]?.version === value.version, "The first changelog entry names this version");
export type TrackTopicsSettings = z.infer<typeof TrackTopicsSettingsSchema>;

export async function loadTrackTopicsSettings(root: string, file = SETTINGS_FILE): Promise<TrackTopicsSettings> {
  return TrackTopicsSettingsSchema.parse(JSON.parse(await readFile(join(root, file), "utf8")));
}
