import { describe, expect, test } from "bun:test";
import {
  deriveDigestItemId,
  deriveUrlKey,
  DIGEST_SELECTED_ARTICLES_VERSION,
  readDigestSelection,
} from "@idhazh/common-contracts";
import { TOKENS_PER_WORD_AT_THE_CUT, wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";
import { prepareDigestShardArticles } from "../src/prepare-digest-shard-articles";

function selectionWith(text: string, workerAssignment = 0, dispatchCount = 1) {
  const canonicalUrl = "https://news.example/worker-item";
  const urlKey = deriveUrlKey(canonicalUrl);
  const instant = "2026-12-18T12:00:00Z";
  const article = {
    url_key: urlKey,
    feed_id: "news-feed",
    publisher_id: null,
    canonical_url: canonicalUrl,
    title: "A recorded headline",
    categories: [],
    author: null,
    published_at: instant,
    published_at_source: "selection",
    weight: 1,
    word_count: 8,
    substance_word_count: 8,
    editorial_rank: 1,
    estimated_work: 8,
    worker_assignment: workerAssignment,
    ratings: {
      base_article_score: 1,
      marginal_score: 1,
      adjustments: [
        { term: "article_pass_rate", value: 0 },
        { term: "substance_quality_score", value: 0 },
        { term: "domain_diversity_penalty", value: 0 },
        { term: "feed_diversity_penalty", value: 0 },
        { term: "novelty_bonus", value: 0 },
      ],
      recency_score: 0,
      feed_authority_score: 1,
    },
    timing_at: instant,
    timing_basis: "first_seen",
    age_hours: 0,
    freshness_cutoff_at: "2026-12-17T12:00:00Z",
    occurrence_id: "018d6f76-7b6e-4e5e-8a3a-efac5c7d72f2",
    fetched_at: instant,
    extractor_version: "extractor-1",
    sanitizer_version: "sanitizer-1",
    article_text: text,
    tier: 1,
    item_id: deriveDigestItemId(urlKey),
  };
  return readDigestSelection({
    schema_version: DIGEST_SELECTED_ARTICLES_VERSION,
    run_id: "2026-12-18-1",
    attempt: 1,
    date: "2026-12-18",
    evaluated_at: instant,
    producer_sha: "a".repeat(40),
    config_sha256: "b".repeat(64),
    rank_offset: 0,
    articles: [article],
  }, dispatchCount);
}

describe("prepareDigestShardArticles", () => {
  test("caps by the shared token estimate while retaining the full source for scoring", () => {
    const capTokens = 10;
    const capWords = wordsAtTokenCap(capTokens);
    const sourceText = Array.from({ length: capWords + 2 }, (_, index) => `word${index}`).join(" ");
    const selection = selectionWith(sourceText);
    const [prepared] = prepareDigestShardArticles({
      selection,
      shard: 0,
      dispatchCount: 1,
      truncationCapTokens: capTokens,
      minimumSourceWords: capWords + 1,
    });

    expect(prepared).toBeDefined();
    expect(prepared!.fields.text).toBe(Array.from({ length: capWords }, (_, index) => `word${index}`).join(" "));
    expect(prepared!.fields.word_count).toBe(capWords);
    expect(prepared!.fields.source_word_count).toBe(capWords + 2);
    expect(prepared!.fields.token_count).toBe(Math.trunc(capWords * TOKENS_PER_WORD_AT_THE_CUT));
    expect(prepared!.fields.truncated).toBe(true);
    expect(prepared!.fields.truncated_at_tokens).toBe(capTokens);
    expect(prepared!.fields.brief).toBe(false);
    expect(prepared!.sourceText).toBe(sourceText);
  });

  test("keeps unchanged text and counts non-ASCII whitespace as Python split does", () => {
    const sourceText = "alpha\u001c beta\u00a0gamma 🌍";
    const selection = selectionWith(sourceText);
    const [prepared] = prepareDigestShardArticles({
      selection,
      shard: 0,
      dispatchCount: 1,
      truncationCapTokens: 100,
      minimumSourceWords: 5,
    });

    expect(prepared!.fields.text).toBe(sourceText);
    expect(prepared!.fields.word_count).toBe(4);
    expect(prepared!.fields.source_word_count).toBe(4);
    expect(prepared!.fields.brief).toBe(true);
    expect(prepared!.fields.truncated).toBe(false);
    expect(prepared!.fields.truncated_at_tokens).toBeNull();
  });

  test("does not prepare a different worker's article", () => {
    const otherSelection = selectionWith("only worker zero", 1, 2);

    expect(prepareDigestShardArticles({
      selection: otherSelection,
      shard: 0,
      dispatchCount: 2,
      truncationCapTokens: 100,
      minimumSourceWords: 1,
    })).toEqual([]);
  });

  test("keeps the selected timing basis at whole seconds", () => {
    const selection = selectionWith("some source text");
    selection.articles[0]!.timing_at = "2026-12-17T09:30:12.123Z";
    selection.articles[0]!.fetched_at = "2026-12-18T12:00:00.456Z";
    const [prepared] = prepareDigestShardArticles({
      selection, shard: 0, dispatchCount: 1, truncationCapTokens: 100, minimumSourceWords: 1,
    });
    expect(prepared!.fields.published_at).toBe("2026-12-17T09:30:12Z");
    expect(prepared!.fields.fetched_at).toBe("2026-12-18T12:00:00Z");
  });
});
