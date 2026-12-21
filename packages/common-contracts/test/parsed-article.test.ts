/** Does the private parsed text record keep its full resource identity without credentials? */
import { expect, test } from "bun:test";
import { PARSED_ARTICLE_VERSION, ParsedArticleSchema, deriveUrlKey } from "../src/index";

test("parsed article records retain resource queries and reject unsafe or unrelated fields", () => {
  const canonical_url = "https://news.example/article?edition=2";
  const row = {
    schema_version: PARSED_ARTICLE_VERSION, run_id: "2026-11-30-700", attempt: 2, git_sha: "a".repeat(40),
    candidate_id: "70b6e926-7f51-458e-b93f-39e98477186e", canonical_url, url_key: deriveUrlKey(canonical_url),
    title: "Test article", feed_id: "test-feed", feed_title: "Test feed", feed_url: "https://news.example/rss",
    publisher_id: null, author: null, categories: [], published_at: null, collected_at: "2026-11-30T12:00:00Z",
    article_text: "Uncapped article prose.", word_count: 3,
  };
  expect(ParsedArticleSchema.parse(row)).toEqual(row);
  const signed = "https://news.example/article?%61ccess_token=fixture";
  for (const change of [
    { canonical_url: signed, url_key: deriveUrlKey(signed) },
    { canonical_url: "https://news.example/article" },
    { feed_url: "https://test:fixture@news.example/rss" },
    { headers: {} },
    { collected_at: "2026-11-30T12:00:00+01:00" },
    { schema_version: undefined },
  ]) expect(ParsedArticleSchema.safeParse({ ...row, ...change }).success).toBe(false);
});
