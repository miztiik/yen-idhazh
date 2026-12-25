import { describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  deriveDigestItemId,
  deriveUrlKey,
  DIGEST_SELECTED_ARTICLES_VERSION,
  readDigestSelection,
} from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { TOKENS_PER_WORD_AT_THE_CUT, wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";
import { buildDigestSummary } from "../src/build-digest-summary";
import { recordedDigestExchange, type RecordedDigestTransport } from "./recorded-digest-serving";
import { fitDigestSummaryArticle } from "../src/fit-digest-summary-article";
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

describe("fitDigestSummaryArticle", () => {
  const excerpt = "The source puts wind output at 40 MW,\naccording to its provisional report.";
  const source = `${excerpt}\n\nThe measurement was not independently audited.`;
  const contextWindowTokens = 20;
  const replyLimit = 5;

  async function fitWith(input: {
    count: (prompt: string, signal?: AbortSignal) => number | Promise<number>;
    finish?: (payload: Record<string, unknown>) => Record<string, unknown>;
    thinking?: boolean;
    requestMs?: number;
    shardMs?: number;
    cap?: number;
    text?: string;
  }) {
    const transport: RecordedDigestTransport = async (url, payload, _timeout, signal) => {
      if (url.endsWith("/apply-template")) return { prompt: JSON.stringify(payload.messages) };
      if (url.endsWith("/tokenize")) {
        return { tokens: Array(await input.count(String(payload.content), signal)).fill(1) };
      }
      if (input.finish === undefined) throw new Error("An unadmitted source must not reach generation");
      return input.finish(payload);
    };
    const runtime = await recordedDigestExchange(resolve(import.meta.dir, "../../.."), transport);
    const exchange = {
      ...runtime, contextWindowTokens, reportPromptCount: () => {},
      summarize: { ...runtime.summarize, max_prompt_tokens: input.cap ?? 1_000 },
      runtime: {
        ...runtime.runtime, thinkingEnabled: input.thinking ?? false, timeoutMs: input.requestMs ?? 5_000,
        sampling: { ...runtime.runtime.sampling, max_tokens: replyLimit },
      },
    };
    const [item] = prepareDigestShardArticles({
      selection: selectionWith(input.text ?? source), shard: 0, dispatchCount: 1,
      truncationCapTokens: 100, minimumSourceWords: 1,
    });
    const signal = new AbortController().signal;
    const fitted = await fitDigestSummaryArticle({
      item: item!, exchange, shardDeadline: performance.now() + (input.shardMs ?? 5_000), signal,
    });
    const article = ArticleSchema.parse({ ...fitted.fields, section_id: null, tags: [] });
    return {
      article,
      summarize: () => buildDigestSummary({
        article, exchange, attempt: 1, generatedAt: article.fetched_at, signal, admission: fitted.summaryAdmission,
      }),
    };
  }

  test("keeps a positive-room article intact and reuses the count when clamping its reply", async () => {
    const counted: string[] = [];
    const sent: Record<string, unknown>[] = [];
    const { article, summarize } = await fitWith({
      count: prompt => { counted.push(prompt); return contextWindowTokens - 1; },
      finish: payload => {
        sent.push(payload);
        return { choices: [{ finish_reason: "length", message: { content: "" } }],
          usage: { prompt_tokens: contextWindowTokens - 1, completion_tokens: 1 } };
      },
    });
    expect(article.text).toBe(source);
    expect(article).not.toHaveProperty("context_cropped");
    expect((await summarize()).summary.failure_code).toBe("output_truncated");
    expect(sent[0]!.max_tokens).toBe(1);
    expect(counted).toEqual([JSON.stringify(sent[0]!.messages)]);
  });

  test("cuts at the longest paragraph break within the prompt cap and drops the headline", async () => {
    const text = "Alpha one two.\n\nBravo three four.\n\nCharlie five six.";
    const counted: string[] = [];
    const { article } = await fitWith({
      text, cap: 12,
      count: prompt => {
        counted.push(prompt);
        return 4 + 4 * ["Alpha", "Bravo", "Charlie"].filter(word => prompt.includes(word)).length;
      },
    });
    expect(article).toMatchObject({
      text: "Alpha one two.\n\nBravo three four.", word_count: 6, source_word_count: 9,
      context_cropped: true, truncated: true,
    });
    expect(counted[0]).toContain("A recorded headline");
    expect(counted.slice(1).filter(prompt => prompt.includes("A recorded headline"))).toEqual([]);
  });

  test("cuts a thinking preset to the prompt cap without asking for reply room", async () => {
    const { article } = await fitWith({
      thinking: true, cap: contextWindowTokens - 1,
      count: prompt => prompt.includes("independently audited") ? contextWindowTokens : contextWindowTokens - 1,
    });
    expect(article.text).toBe(excerpt);
    expect(article.context_cropped).toBe(true);
  });

  test("cuts at a word when no paragraph break leaves reply room", async () => {
    const { article } = await fitWith({
      count: prompt => prompt.includes("provisional")
        ? contextWindowTokens : contextWindowTokens - replyLimit,
    });
    expect(article.text).toBe("The source puts wind output at 40 MW,\naccording to its");
    expect(article).toMatchObject({ word_count: 11, context_cropped: true });
  });

  test("refuses a source when not even one word leaves reply room", async () => {
    let probes = 0;
    const { article, summarize } = await fitWith({
      count: () => {
        probes += 1;
        return probes === 1 ? contextWindowTokens : contextWindowTokens - replyLimit + 1;
      },
    });
    expect(article.text).toBe(source);
    expect(article).not.toHaveProperty("context_cropped");
    const { summary } = await summarize();
    expect(summary.failure_code).toBe("context_exceeded");
    expect(summary.failure_detail).toContain("no source prefix fits");
  });

  for (const bound of ["request", "shard"] as const) {
    test(`reports a crop timeout when the ${bound} deadline interrupts the candidate count`, async () => {
      let candidateAnswered = false;
      let probes = 0;
      const { article, summarize } = await fitWith({
        ...(bound === "request" ? { requestMs: 750 } : { shardMs: 750 }),
        count: async (_prompt, signal) => {
          probes += 1;
          if (probes === 1) return contextWindowTokens;
          await sleep(2_000, undefined, { signal });
          candidateAnswered = true;
          return contextWindowTokens - replyLimit;
        },
      });
      expect(probes).toBe(2);
      expect(candidateAnswered).toBe(false);
      expect(article.text).toBe(source);
      expect((await summarize()).summary).toMatchObject({
        failure_code: "model_timed_out", failure_detail: "Digest source crop search timed out",
      });
    });
  }
});
