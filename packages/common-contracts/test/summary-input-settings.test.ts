/** Which projected extraction settings and feed names does the summary panel accept? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  ExtractCapProjectionSchema,
  parseSourceFeedNames,
  SourceFeedNamesProjectionSchema,
} from "../src/schemas/summary-input-settings.schema";
import { TOKENS_PER_WORD_AT_THE_CUT, wordsAtTokenCap } from "../src/words-at-token-cap";

describe("summary input settings projections", () => {
  test("accepts a configured cap and rejects one below its minimum", () => {
    expect(ExtractCapProjectionSchema.parse({ extract: { truncation_cap_tokens: 300 } })
      .extract.truncation_cap_tokens).toBe(300);
    expect(ExtractCapProjectionSchema.safeParse({
      extract: { truncation_cap_tokens: 255 },
    }).success).toBe(false);
  });

  test("keeps live-then-retired feed names and rejects duplicate identities", () => {
    expect(parseSourceFeedNames({
      feeds: [{ id: "live-feed", title: "Live", url: "https://example.test/live" }],
      retired: [{ id: "old-feed", title: "Retired", status: "retired" }],
      salience: [],
    })).toEqual({ "live-feed": "Live", "old-feed": "Retired" });
    expect(SourceFeedNamesProjectionSchema.safeParse({
      feeds: [{ id: "same-feed", title: "Live" }],
      retired: [{ id: "same-feed", title: "Retired" }],
    }).success).toBe(false);
  });

  test("rejects identities and titles outside the Python projection's fields", () => {
    expect(SourceFeedNamesProjectionSchema.safeParse({
      feeds: [{ id: "Not a slug", title: "Feed" }],
    }).success).toBe(false);
    expect(SourceFeedNamesProjectionSchema.safeParse({
      feeds: [{ id: "valid-feed", title: "" }],
    }).success).toBe(false);
  });

  test("rounds the configured token budget down to the same word boundary", () => {
    expect([0, 1, 100, 2500, 2501].map(wordsAtTokenCap)).toEqual([0, 0, 73, 1834, 1835]);
  });

  test("cuts by the recorded tokenizer reading", () => {
    const readings = JSON.parse(readFileSync(
      new URL("../../../backend/idhazh/tokenizer-budget-readings.json", import.meta.url), "utf8",
    ));
    expect(TOKENS_PER_WORD_AT_THE_CUT).toBe(readings.tokens_per_word.value);
  });
});
