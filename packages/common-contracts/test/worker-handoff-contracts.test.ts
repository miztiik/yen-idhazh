import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import { ARTICLE_VERSION, ArticleSchema } from "../src/schemas/article.schema";
import { SUMMARY_VERSION, SummarySchema, normalizeSummaryProse } from "../src/schemas/summary.schema";

function fixture(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(`../../../tests/fixtures/contracts/${path}`, import.meta.url), "utf8"));
}

function numberField(record: Record<string, unknown>, field: string): number {
  const value = record[field];
  if (typeof value !== "number") throw new Error(`fixture field ${field} must be a number`);
  return value;
}

test("Article reads retained legacy payloads and the current label variant", () => {
  const legacy = ArticleSchema.parse(fixture("article/ok.json"));
  expect(legacy.version).toBe("2026-08-21");
  expect("vertical" in legacy).toBe(true);

  const currentSource = fixture("article/ok.json");
  const {
    vertical: _vertical, desk: _desk, secondary_desk: _secondaryDesk, lenses: _lenses,
    source_url: _sourceUrl, carried_by: _carriedBy, ...common
  } = currentSource;
  const current = ArticleSchema.parse({ ...common, section_id: null, tags: [] });
  expect(current).toMatchObject({ section_id: null, tags: [], version: "2026-08-21" });
  expect("vertical" in current).toBe(false);
  expect(ArticleSchema.safeParse({ ...common, section_id: null, tags: ["trade", "trade"] }).success).toBe(false);
  expect(ArticleSchema.safeParse({ ...common, section_id: null }).success).toBe(false);

  const { version: _version, ...unstampedCommon } = common;
  const unstamped = ArticleSchema.parse({ ...unstampedCommon, section_id: null, tags: [] });
  expect(unstamped.version).toBe("2026-12-08");
  expect(unstamped).not.toHaveProperty("context_cropped");
});

test("Article requires a strict marker, supported version and shorter text for a context crop", () => {
  const source = fixture("article/ok.json");
  const cropped = {
    ...source, version: ARTICLE_VERSION, context_cropped: true, text: "Saved excerpt.",
    word_count: 2, source_word_count: 4, truncated: true, truncated_at_tokens: null,
  };
  expect(ArticleSchema.parse(cropped)).toMatchObject({ context_cropped: true, truncated_at_tokens: null });
  expect(ArticleSchema.parse({ ...cropped, truncated_at_tokens: 3 }).truncated_at_tokens).toBe(3);
  expect(ArticleSchema.parse({ ...source, context_cropped: false }).context_cropped).toBe(false);
  for (const invalid of [
    { context_cropped: "true" }, { context_cropped: 1 }, { context_cropped: null },
    { version: source.version }, { version: undefined }, { truncated: false },
    { source_word_count: null }, { word_count: 0 }, { word_count: 4 },
    { status: "extract_failed", title_source: null, failure_detail: "Recorded extract failure" },
  ]) {
    expect(ArticleSchema.safeParse({ ...cropped, ...invalid }).success).toBe(false);
  }
});

test("Article preserves retained failures and rejects identity, state, and label contradictions", () => {
  const failed = fixture("article/fetch-failed.json");
  expect(ArticleSchema.parse(failed).status).toBe("fetch_failed");
  expect(ArticleSchema.safeParse({ ...failed, failure_code: "unknown" }).success).toBe(true);
  const source = fixture("article/ok.json");
  for (const invalid of [
    { ...source, url_key: "0".repeat(64) },
    { ...source, status: "fetch_failed" },
    { ...source, truncated: true },
    { ...source, failure_code: "model_unreachable" },
    { ...source, tags: ["trade"], section_id: null },
    { ...source, section_id: null },
  ]) {
    expect(ArticleSchema.safeParse(invalid).success).toBe(false);
  }
});

test("Summary reads retained versions and removes the retired length action", () => {
  const summary = SummarySchema.parse(fixture("summary/ok.json"));
  expect(summary.version).toBe("2026-08-21T02:00");
  expect(summary.article_kind).toBeNull();

  const titled = fixture("summary/titled.json");
  const historic = SummarySchema.parse({ ...titled, length_action: "legacy" });
  expect(historic.version).toBe("2026-08-23");
  expect("length_action" in historic).toBe(false);
  expect(historic.title).toBe("Example Lab publishes smaller inference model under a permissive licence");
  const { version: _version, ...unstamped } = fixture("summary/ok.json");
  expect(SummarySchema.parse(unstamped).version).toBe(SUMMARY_VERSION);
});

test("Summary recomputes its digest and enforces state, cache, call totals, and failure stage", () => {
  const source = fixture("summary/titled.json");
  const inputTokens = numberField(source, "input_tokens");
  const outputTokens = numberField(source, "output_tokens");
  const prefillMs = numberField(source, "prefill_ms");
  const decodeMs = numberField(source, "decode_ms");
  const cachedTokens = numberField(source, "cached_tokens");
  const secondCall = {
    kind: "summarize",
    prefill_ms: prefillMs,
    decode_ms: decodeMs,
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cached_tokens: cachedTokens,
  };
  for (const invalid of [
    { ...source, output_digest: "0".repeat(64) },
    { ...source, status: "failed" },
    { ...source, cached_tokens: inputTokens + 1 },
    { ...source, prefill_ms: prefillMs + 1, call_2: secondCall },
    { ...source, failure_code: "http_server_error" },
  ]) {
    expect(SummarySchema.safeParse(invalid).success).toBe(false);
  }

  const failed = fixture("summary/failed.json");
  expect(SummarySchema.parse(failed).status).toBe("failed");
  expect(SummarySchema.safeParse({ ...failed, failure_code: "unknown" }).success).toBe(true);
});

test("Summary applies the existing read-side prose normalization before digest validation", () => {
  const source = fixture("summary/ok.json");
  const normalized = "First line\n\nSecond paragraph.";
  const parsed = SummarySchema.parse({
    ...source,
    summary: "First line\r\n \r\nSecond\tparagraph.",
    output_digest: "33e595bb06f51f3ff3ba50aaf7bad1397f41217b8ed3a1d38eafe62f62d336df",
  });
  expect(parsed.summary).toBe(normalized);
  expect(normalizeSummaryProse("First line\r\n \r\nSecond\tparagraph.")).toBe(normalized);
});
