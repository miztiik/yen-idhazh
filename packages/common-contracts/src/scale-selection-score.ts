/** What score from 0 to 1 does an article's selection points become? */
import type { FeedIngestConfig } from "./schemas/config.schema";

/** The most points one article can earn: every part at its configured best (a feed weight is at most 1). */
export function maximumSelectionScore({ triage, curate_articles }: FeedIngestConfig): number {
  const { source_authority_weight, substance, diversity } = curate_articles;
  return source_authority_weight + triage.recency_weight + substance.length_scores.full
    + substance.entity_density_weight + diversity.novelty_bonus;
}

/** Points below zero score 0. */
export const toSelectionScore = (points: number, ceiling: number): number =>
  Math.min(1, Math.max(0, points) / ceiling);
