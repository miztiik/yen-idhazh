/** Prepare selected digest articles with the configured model-input cap. */
import { readDigestSelection, deriveDigestRankScore } from "@idhazh/common-contracts";
import { TOKENS_PER_WORD_AT_THE_CUT, wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";

type Selection = ReturnType<typeof readDigestSelection>;
export type PreparedDigestArticle = ReturnType<typeof prepareDigestShardArticles>[number];

export function splitDigestSourceWords(text: string): string[] {
  return text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean);
}

export function estimateDigestSourceTokens(words: number): number {
  return Math.trunc(words * TOKENS_PER_WORD_AT_THE_CUT);
}

export function prepareDigestShardArticles(input: {
  selection: Selection;
  shard: number;
  dispatchCount: number;
  truncationCapTokens: number;
  minimumSourceWords: number;
}) {
  const { selection, shard, dispatchCount, truncationCapTokens, minimumSourceWords } = input;
  if (
    !Number.isSafeInteger(dispatchCount)
    || dispatchCount < 1
    || !Number.isSafeInteger(shard)
    || shard < 0
    || shard >= dispatchCount
  ) {
    throw new Error("Digest worker shard is outside the selected dispatch matrix");
  }
  if (!Number.isSafeInteger(truncationCapTokens) || truncationCapTokens <= 0) {
    throw new Error("Digest worker requires a positive truncation cap");
  }
  if (!Number.isSafeInteger(minimumSourceWords) || minimumSourceWords < 0) {
    throw new Error("Digest worker requires a nonnegative minimum source length");
  }

  const allowedWords = wordsAtTokenCap(truncationCapTokens);
  return selection.articles
    .filter(article => article.worker_assignment === shard)
    .map((selected) => {
      const sourceText = selected.article_text;
      const sourceWords = splitDigestSourceWords(sourceText);
      if (sourceWords.length === 0) {
        throw new Error("Selected digest article has no usable source text");
      }
      if (allowedWords < 1) {
        throw new Error("Configured truncation cap cannot retain a source word");
      }
      const truncated = sourceWords.length > allowedWords;
      const words = truncated ? sourceWords.slice(0, allowedWords) : sourceWords;
      const text = truncated ? words.join(" ") : sourceText;
      return {
        selected,
        sourceText,
        fields: {
          item_id: selected.item_id,
          url_key: selected.url_key,
          canonical_url: selected.canonical_url,
          source_id: selected.feed_id,
          tier: selected.tier,
          rank_score: deriveDigestRankScore(selected.ratings.base_article_score, selection.rank_offset),
          title: selected.title,
          title_source: "feed",
          text,
          word_count: words.length,
          source_word_count: sourceWords.length,
          token_count: estimateDigestSourceTokens(words.length),
          brief: sourceWords.length < minimumSourceWords,
          truncated,
          truncated_at_tokens: truncated ? truncationCapTokens : null,
          published_at: selected.timing_at?.replace(/\.\d+Z$/u, "Z") ?? null,
          fetched_at: selected.fetched_at.replace(/\.\d+Z$/u, "Z"),
          status: "ok",
          extractor_version: selected.extractor_version,
          sanitizer_version: selected.sanitizer_version,
        },
      };
    });
}
