/** Does the digest's rank score run from 0 to 1 over the most an article can earn? */
import { expect, test } from "bun:test";
import { deriveDigestRankScore } from "../src";
import type { SelectedArticleRatings } from "../src/schemas/selected-article-ratings.schema";

function ratings(base: number, ceiling?: number): SelectedArticleRatings {
  const terms = ["article_pass_rate", "substance_quality_score", "domain_diversity_penalty", "feed_diversity_penalty", "novelty_bonus"] as const;
  return {
    base_article_score: base, marginal_score: 0, recency_score: 0, feed_authority_score: base,
    adjustments: [...terms.map(term => ({ term, value: 0 })),
      ...(ceiling === undefined ? [] : [{ term: "score_ceiling" as const, value: ceiling }])],
  };
}

test("the base plus offset is scaled by the ceiling plus offset", () => {
  expect(deriveDigestRankScore(ratings(1.5593, 3.05), 0.25)).toBe(0.5483);
  expect(deriveDigestRankScore(ratings(3.05, 3.05), 0.25)).toBe(1);
  expect(deriveDigestRankScore(ratings(-0.25, 3.05), 0.25)).toBe(0);
});

test("a plan saved without a ceiling keeps raw points to four decimals", () => {
  expect(deriveDigestRankScore(ratings(0.0174), 0.25)).toBe(0.2674);
});
