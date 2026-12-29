/** What rank score does the digest save for a selected article? */
import { roundScore } from "./scale-selection-score";

export const deriveDigestRankScore = (baseArticleScore: number, rankOffset: number): number =>
  roundScore(baseArticleScore + rankOffset);
