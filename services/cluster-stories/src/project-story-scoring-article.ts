/** Project encoded article metadata as the Python digest reader does before scoring. */
import type { Article } from "./declare-cluster-contracts";
import { ClusterInputError } from "./cluster-errors";
import { SPACE, splitPublishedWords } from "./story-unicode";

// DigestItem's UntrustedLine bound; the raw encoder input is not subject to this projection.
const DIGEST_TITLE_MAX_CODE_POINTS = 500;
const blankLines = new RegExp(`\\n(?:(?!\\n)[${SPACE}])*\\n[${SPACE}]*`, "u");

export function projectStoryScoringArticle(article: Article): Article {
  const text = article.summary.replace(/\r\n?/g, "\n").replace(/[\x00-\x09\x0b-\x1f\x7f]/g, " ");
  const summary = text.split(blankLines).map(part => splitPublishedWords(part).join(" "))
    .filter(Boolean).join("\n\n");
  if (article.title.length === 0 || [...article.title].length > DIGEST_TITLE_MAX_CODE_POINTS || !summary ||
      (article.rank_score !== null && article.rank_score < 0) ||
      (article.time_source !== null && (article.time_source !== "unknown") !== (article.published_at !== null))) {
    throw new ClusterInputError("An encoded article does not fit the published digest projection");
  }
  return { ...article, summary };
}
