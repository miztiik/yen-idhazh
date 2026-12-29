/** What rank score from 0 to 1 does the digest save for a selected article? */
import { roundScore, toSelectionScore } from "./scale-selection-score";
import type { SelectedArticleRatings } from "./schemas/selected-article-ratings.schema";

/** The base score plus the offset, over the most an article can earn plus the offset. */
export function deriveDigestRankScore(ratings: SelectedArticleRatings, rankOffset: number): number {
  const points = ratings.base_article_score + rankOffset;
  const ceiling = ratings.adjustments.find(entry => entry.term === "score_ceiling")?.value;
  // Plans saved without a ceiling keep raw points.
  return ceiling === undefined ? roundScore(points) : toSelectionScore(points, ceiling + rankOffset);
}
