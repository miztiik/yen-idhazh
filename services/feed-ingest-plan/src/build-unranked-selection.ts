/** Which digest selected-articles artifact do pages that were read but never ranked make? */
import { createCandidateId, SelectedArticleAdjustmentSchema } from "@idhazh/common-contracts";
import type { DigestExtraction, DigestSelectedArticlesArtifact, SelectedArtifactArticle } from "@idhazh/common-contracts";
import { buildDigestSelectedArtifact } from "./build-digest-selected-artifact";
import type { GivenPageRead } from "./read-given-page";

// Nothing is ranked, so the rank (a rating plus this offset) is zero for every page.
const UNRANKED_RANK_OFFSET = 0;

/**
 * Pages in the order named, dealt to shards round robin; position is the editorial rank. Nothing is rated:
 * every score is zero, no page has an age, and publication and the freshness cutoff are the selection's own instant.
 */
export function buildUnrankedSelection(input: {
  pages: readonly GivenPageRead[];
  execution: number; attempt: number; shardCount: number;
  commit: string; configSha256: string; evaluatedAt: string;
}): DigestSelectedArticlesArtifact {
  const { pages, evaluatedAt } = input;
  const date = evaluatedAt.slice(0, 10);
  const content = pages.map((page, position): SelectedArtifactArticle => ({
    url_key: page.url_key, feed_id: page.feed_id, publisher_id: page.publisher_id,
    canonical_url: page.canonical_url, title: page.title, categories: [], author: null,
    published_at: evaluatedAt, published_at_source: "selection",
    weight: page.weight, word_count: page.word_count, substance_word_count: page.word_count,
    editorial_rank: position + 1, estimated_work: page.word_count,
    worker_assignment: position % input.shardCount,
    ratings: {
      base_article_score: 0, marginal_score: 0, recency_score: 0, feed_authority_score: 0,
      adjustments: SelectedArticleAdjustmentSchema.shape.term.options.map(term => ({ term, value: 0 })),
    },
    timing_at: null, timing_basis: "unavailable", age_hours: null, freshness_cutoff_at: evaluatedAt,
    article_text: page.article_text,
  }));
  const extractions = new Map<string, DigestExtraction>(pages.map(page => [page.url_key, {
    occurrence_id: createCandidateId(), fetched_at: page.fetched_at,
    extractor_version: page.extractor_version, sanitizer_version: page.sanitizer_version,
  }]));
  return buildDigestSelectedArtifact({
    header: { run_id: `${date}-${input.execution}`, attempt: input.attempt, date, evaluated_at: evaluatedAt },
    content, extractions, tiers: new Map(pages.map(page => [page.feed_id, page.tier])),
    configSha256: input.configSha256, producerSha: input.commit, rankOffset: UNRANKED_RANK_OFFSET,
  });
}
