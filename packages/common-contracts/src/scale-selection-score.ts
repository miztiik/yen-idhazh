/** What score from 0 to 1 does an article's selection points become? */
import type { FeedIngestConfig } from "./schemas/config.schema";

/** The saved adjustments, in their saved order. */
export const SELECTION_SCORE_PARTS = [
  "article_pass_rate", "substance_quality_score", "domain_diversity_penalty", "feed_diversity_penalty", "novelty_bonus",
] as const;

type ScorePart = "feed_authority_score" | "recency_score" | typeof SELECTION_SCORE_PARTS[number];
type Maximum = (config: FeedIngestConfig) => number;
const onlySubtracts: Maximum = () => 0;

/** The most points each part can add. A part without an entry here does not type-check. */
const PART_MAXIMA: Readonly<Record<ScorePart, Maximum>> = {
  feed_authority_score: config => config.curate_articles.source_authority_weight, // a feed weight is at most 1
  recency_score: config => config.triage.recency_weight,
  article_pass_rate: onlySubtracts,
  substance_quality_score: ({ curate_articles: { substance } }) => substance.length_scores.full + substance.entity_density_weight,
  domain_diversity_penalty: onlySubtracts,
  feed_diversity_penalty: onlySubtracts,
  novelty_bonus: config => config.curate_articles.diversity.novelty_bonus,
};

/** Saved scores keep four decimals. The validator recomputes them, so this is part of the saved format. */
export function roundScore(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

export const maximumSelectionScore = (config: FeedIngestConfig): number =>
  roundScore(Object.values(PART_MAXIMA).reduce((total, maximum) => total + maximum(config), 0));

/** Points below zero score 0. */
export const toSelectionScore = (points: number, ceiling: number, decimals?: number): number =>
  roundScore(Math.min(1, Math.max(0, points) / ceiling), decimals);
