import { expect, test } from "bun:test";
import {
  deriveDigestItemId, deriveUrlKey, DIGEST_SELECTED_ARTICLES_VERSION, readDigestSelection,
} from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { deriveSummaryOutputDigest, SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { buildDigestItemHealthRow } from "../src/build-digest-item-health-row";

function item() {
  const date = "2026-12-18";
  const instant = `${date}T12:00:00Z`;
  const url = "https://news.example/item";
  const urlKey = deriveUrlKey(url);
  const itemId = deriveDigestItemId(urlKey);
  const writer = {
    run_id: `${date}-1`, attempt: 1, job: "work", pipeline_name: "digest",
    task_name: "work", shard: 0, producer: "worker", git_sha: "a".repeat(40),
  } as const;
  const selection = readDigestSelection({
    schema_version: DIGEST_SELECTED_ARTICLES_VERSION, run_id: writer.run_id, attempt: 1,
    date, evaluated_at: instant, producer_sha: "a".repeat(40), config_sha256: "b".repeat(64),
    rank_offset: 2, articles: [{
      item_id: itemId, url_key: urlKey, canonical_url: url, feed_id: "news-feed",
      publisher_id: null, title: "Headline", categories: [], author: null, published_at: `${date}T11:00:00Z`,
      published_at_source: "selection", weight: 0.6, word_count: 4, substance_word_count: 4,
      editorial_rank: 1, estimated_work: 4, worker_assignment: 0, tier: 2,
      ratings: { base_article_score: 1, marginal_score: 1,
        adjustments: [
          { term: "article_pass_rate", value: 0 }, { term: "substance_quality_score", value: 0 },
          { term: "domain_diversity_penalty", value: 0 }, { term: "feed_diversity_penalty", value: 0 },
          { term: "novelty_bonus", value: 0 },
        ], recency_score: 0.2, feed_authority_score: 0.8 },
      timing_at: instant, timing_basis: "first_seen", age_hours: 0,
      freshness_cutoff_at: `${date}T00:00:00Z`,
      occurrence_id: "018d6f76-7b6e-4e5e-8a3a-efac5c7d72f2", fetched_at: instant,
      extractor_version: "extractor", sanitizer_version: "sanitizer", article_text: "Some source text.",
    }],
  }, 1);
  const article = ArticleSchema.parse({
    item_id: itemId, url_key: urlKey, canonical_url: url, source_id: "news-feed", tier: 2,
    rank_score: 3, title: "Headline", text: "Some source text.", word_count: 3,
    source_word_count: 6, token_count: 4, truncated: true, truncated_at_tokens: 4,
    fetched_at: instant, status: "ok", extractor_version: "extractor",
    sanitizer_version: "sanitizer", section_id: null, tags: [],
  });
  const text = "A measured summary.";
  const summary = SummarySchema.parse({
    item_id: itemId, url_key: urlKey, title: "Headline", summary: text,
    output_digest: deriveSummaryOutputDigest(text, "Headline"), model_id: "model-a",
    generated_at: instant, status: "ok", call_2: {
      kind: "summarize", prefill_ms: 10, decode_ms: 20,
      input_tokens: 100, output_tokens: 25, cached_tokens: 40,
    }, prefill_ms: 10, decode_ms: 20, input_tokens: 100, output_tokens: 25, cached_tokens: 40,
  });
  return { selection, writer, article, summary, instant };
}

test("records actual selection, clocks and both model calls without inventing missing measurements", () => {
  const { selection, writer, article, summary, instant } = item();
  const visual = VisualDecisionSchema.parse({
    item_id: article.item_id, url_key: article.url_key, model_id: summary.model_id,
    decided_at: instant, kind: "chart", spec: "{}", visual_state: "render_failed",
    failure_detail: "Rendering failed", planned_type: "bar", downgrade_depth: 0,
  });
  const row = buildDigestItemHealthRow({
    selection, writer, article, summary, visual,
    visualCall: { kind: "visual_plan", prefill_ms: 2, decode_ms: 3,
      input_tokens: 50, output_tokens: 8, cached_tokens: 4 },
    measurements: { item_started_at: instant, item_ended_at: instant, item_total_ms: 91,
      summarize_ms: 60, visual_plan_ms: 6, visual_plan_ms_is_estimate: false,
      cpu_model: "Recorded CPU", cpu_busy_pct: 20, python_rss_bytes: 256 * 1024 },
  });
  expect(row).toMatchObject({
    stage: "summarize", outcome: "ok", code: null, selection_score: 3, authority_score: null,
    recency_bonus: null, feed_weight: null, time_source: "first_seen",
    published_at: instant,
    item_index: 0, shard_item_count: 1, source_chars: 17, source_words: 3,
    source_words_before_cap: 6, truncation_cap_tokens: 4, summary_words: 3,
    item_total_ms: 91, summarize_ms: 60, visual_plan_ms: 6,
    model_calls: 2, prefill_ms: 12, decode_ms: 23, input_tokens: 150,
    output_tokens: 33, cached_tokens: 44, label_kind: "visual_plan", summary_kind: "summarize",
    planned_type: "bar", rendered_type: null, downgrade_depth: 0, marks: null,
    fetch_ms: null, faithfulness_ms: null, model_wait_ms: null,
    cpu_model: "Recorded CPU", cpu_busy_pct: 20, python_rss_bytes: 256 * 1024, llama_rss_bytes: null,
  });
  expect(row.visual_id).toMatch(/^[a-f0-9]{64}$/u);
});

test("does not treat Summary compatibility values as a measured health call slot", () => {
  const { selection, writer, article, summary } = item();
  const observed = {
    call: "summary" as const, elapsedMs: 45, budgetTokens: 100,
    readings: {
      inputTokens: 100, outputTokens: 25, cachedTokens: null, prefillMs: 10, decodeMs: 20,
      finishReason: "stop", replyChars: 19, slotId: null, kvTokensAtStart: null, prefixShared: null,
    },
  };
  expect(buildDigestItemHealthRow({ selection, writer, article, summary, observedCalls: { summary: observed } }))
    .toMatchObject({ outcome: "ok", model_calls: null, summary_kind: null, input_tokens: null, decode_ms: null });
  expect(buildDigestItemHealthRow({
    selection, writer, article, summary,
    observedCalls: { summary: { ...observed, readings: { ...observed.readings, cachedTokens: 40 } } },
  })).toMatchObject({ model_calls: 1, summary_kind: "summarize", input_tokens: 100, decode_ms: 20 });
});

test("records the planned timing instant and maps each timing basis without inventing score components", () => {
  const { selection, writer, article, summary } = item();
  const selected = selection.articles[0]!;
  const unknown = readDigestSelection({
    ...selection,
    articles: [{
      ...selected, timing_basis: "unavailable", timing_at: null, age_hours: null,
      ratings: { ...selected.ratings, base_article_score: 0.8, marginal_score: 0.8, recency_score: 0 },
    }],
  }, 1);
  expect(buildDigestItemHealthRow({ selection: unknown, writer, article, summary })).toMatchObject({
    published_at: null, time_source: "unknown",
    selection_score: 2.8, authority_score: null, recency_bonus: null, feed_weight: null,
  });
  const feed = readDigestSelection({
    ...selection, articles: [{
      ...selected, published_at_source: "source", timing_basis: "published_at",
      timing_at: selected.published_at,
    }],
  }, 1);
  expect(buildDigestItemHealthRow({ selection: feed, writer, article, summary })).toMatchObject({
    published_at: "2026-12-18T11:00:00Z", time_source: "feed",
  });
});

test("records the first-seen instant rather than the selection publication time, at whole seconds", () => {
  const { selection, writer, article, summary } = item();
  const firstSeen = readDigestSelection({
    ...selection,
    articles: [{ ...selection.articles[0]!, timing_at: "2026-12-18T12:00:00.123Z" }],
  }, 1);
  expect(buildDigestItemHealthRow({ selection: firstSeen, writer, article, summary })).toMatchObject({
    published_at: "2026-12-18T12:00:00Z", time_source: "first_seen",
  });
});

test("records extraction health from the article using the worker's configured extraction limits", () => {
  const { selection, writer, article, summary } = item();
  const source = ArticleSchema.parse({
    ...article,
    text: "$15M, $16M and $17M.",
    word_count: 4,
    source_word_count: 4,
  });
  const row = buildDigestItemHealthRow({
    selection, writer, article: source, summary,
    visualExtractionSettings: { max_per_article: 2, min_chart_points: 2 },
  });

  expect(row).toMatchObject({
    span_integrity: true,
    elements_found: 2,
    element_class: "chartable",
  });
});

test("preserves failure and no-call unknowns, and records a completed evaluation", () => {
  const { selection, writer, article, summary, instant } = item();
  const failed = SummarySchema.parse({
    item_id: article.item_id, url_key: article.url_key, title: null, summary: null,
    output_digest: deriveSummaryOutputDigest(null), model_id: "model-a", generated_at: instant,
    status: "failed", failure_code: "model_timed_out", failure_detail: "Model timed out",
  });
  const failure = buildDigestItemHealthRow({ selection, writer, article, summary: failed });
  expect(failure).toMatchObject({
    stage: "summarize", outcome: "failed", code: "model_timed_out",
    detail: "Model timed out", model_calls: null, input_tokens: null, summarize_ms: null,
  });
  const evaluation = EvalRowSchema.parse({
    date: selection.date, run_id: writer.run_id, item_id: article.item_id, url_key: article.url_key,
    source_url: article.canonical_url, title: "Headline", vertical: null, model_id: summary.model_id,
    summary_attempt: 1, hhem: 0.8, hhem_full: 0.8, hhem_delta: 0, truncation_flagged: true,
    compression: 0.5, band: "high", summary_words: 3, output_digest: summary.output_digest,
    scorer_version: "test-scorer", scored_at: instant,
  });
  const completed = buildDigestItemHealthRow({
    selection, writer, article, summary, evalRow: evaluation, measurements: { faithfulness_ms: 73 },
  });
  expect(completed).toMatchObject({
    stage: "publish", outcome: "ok", faithfulness_ms: 73, model_calls: 1,
    label_kind: null, summary_kind: "summarize", input_tokens: 100,
  });
  expect(() => buildDigestItemHealthRow({
    selection, writer: { ...writer, shard: 1 }, article, summary,
  })).toThrow("identity");
});

test("records degraded articles without a summary and rejects mismatched visual calls", () => {
  const { selection, writer, article, summary } = item();
  const degraded = ArticleSchema.parse({ ...article, failure_code: "too_short" });
  expect(buildDigestItemHealthRow({ selection, writer, article: degraded })).toMatchObject({
    stage: "publish", outcome: "ok", code: "too_short", model_calls: null,
  });
  expect(() => buildDigestItemHealthRow({
    selection, writer, article, summary, visualCall: { ...summary.call_2!, kind: "summarize" },
  })).toThrow("visual call");
});

test("records extraction failures and refuses results belonging to another item", () => {
  const { selection, writer, article, summary, instant } = item();
  const failedArticle = ArticleSchema.parse({
    ...article, status: "extract_failed", text: null, title: null,
    title_source: null, failure_code: "no_text", failure_detail: "= Caf\u00e9 not found",
  });
  expect(buildDigestItemHealthRow({ selection, writer, article: failedArticle })).toMatchObject({
    stage: "extract", outcome: "failed", code: "no_text", detail: "Cafe not found",
    source_chars: null, source_words: null, model_calls: null,
  });
  expect(() => buildDigestItemHealthRow({ selection, writer, article: failedArticle, summary }))
    .toThrow("failed digest article");
  const wrongVisual = VisualDecisionSchema.parse({
    item_id: article.item_id, url_key: article.url_key, model_id: "other-model",
    decided_at: instant, kind: "none", none_reason: "model_declined",
  });
  expect(() => buildDigestItemHealthRow({ selection, writer, article, summary, visual: wrongVisual }))
    .toThrow("visual differs");
});
