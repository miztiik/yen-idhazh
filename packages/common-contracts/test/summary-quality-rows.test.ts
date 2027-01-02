/** Which summary quality ratings may the ledger hold, and what does it keep of a reason that names an address? */
import { expect, test } from "bun:test";
import { SummaryQualityRatingRowContract } from "../src";

const { schema } = SummaryQualityRatingRowContract;

const article = {
  version: "2027-01-02", date: "2027-01-02", run_id: "2027-01-03-1", case_kind: "article", item_id: "ai-01",
  digest_run_id: "2027-01-02-2", length_bucket: "medium", judge_model_id: "judge-model", instrument_id: "prompts-a",
  consistency: 1, informativeness: 1, coherence: 2, fluency: 2, sentences_total: 5, sentences_unsupported: 1,
  key_facts_total: 5, key_facts_kept: 3, consistency_reason: "Says 500 jobs were cut; the article says 50.",
  informativeness_reason: "Misses that the ruling takes effect in March.", coherence_reason: null,
  fluency_reason: null, missed_faults: null, skip_reason: null,
};
const selfCheck = {
  ...article, case_kind: "self_check", length_bucket: null, consistency: 2, informativeness: 2, sentences_total: 4,
  sentences_unsupported: 0, key_facts_total: 4, key_facts_kept: 4, consistency_reason: null,
  informativeness_reason: null, missed_faults: [],
};
const unscored = {
  consistency: null, informativeness: null, coherence: null, fluency: null, sentences_total: null,
  sentences_unsupported: null, key_facts_total: null, key_facts_kept: null, consistency_reason: null,
  informativeness_reason: null,
};
const words = (count: number) => Array.from({ length: count }, (_, index) => `w${index}`).join(" ");

test("rated, self-check and skipped rows are kept as written", () => {
  for (const row of [
    article,
    selfCheck,
    { ...selfCheck, missed_faults: ["number_swap", "word_shuffle"] },
    { ...article, ...unscored, skip_reason: "input_too_long" },
    { ...article, consistency_reason: words(15) },
    { ...article, consistency_reason: "x".repeat(120) },
    { ...article, consistency_reason: null },
  ]) {
    expect<unknown>(schema.parse(row)).toEqual(row);
  }
});

test.each([
  ["a skipped article that keeps a level", { ...unscored, skip_reason: "no_sentences", coherence: 2 }],
  ["a skipped article that keeps a count", { ...unscored, skip_reason: "invalid_reply", key_facts_total: 3, key_facts_kept: 1 }],
  ["a reason on a level of 2", { coherence_reason: "Reads well." }],
  ["a reason on a level not scored", { coherence: null, coherence_reason: "Jumps between two events." }],
  ["a reason of 16 words", { consistency_reason: words(16) }],
  ["a reason of 121 characters", { consistency_reason: "x".repeat(121) }],
  ["a reason on two lines", { consistency_reason: "Says 500 jobs.\nThe article says 50." }],
  ["an article naming missed faults", { missed_faults: [] }],
  ["an article with no length bucket", { length_bucket: null }],
  ["more unsupported sentences than sentences", { sentences_unsupported: 6 }],
  ["more key facts kept than listed", { key_facts_kept: 6 }],
  ["half a sentence count", { sentences_total: null }],
])("refuses %s", (_name, change) => {
  expect(schema.safeParse({ ...article, ...change }).success).toBe(false);
});

test.each([
  ["no list of missed faults", { missed_faults: null }],
  ["a length bucket", { length_bucket: "short" }],
  ["missed faults out of order", { missed_faults: ["word_shuffle", "number_swap"] }],
  ["a fault named twice", { missed_faults: ["interleave", "interleave"] }],
  ["a fault nobody plants", { missed_faults: ["typo"] }],
])("refuses a self-check with %s", (_name, change) => {
  expect(schema.safeParse({ ...selfCheck, ...change }).success).toBe(false);
});

test("a reason naming a web address, an email address or a phone number is stored empty, and the rating stands", () => {
  const row = schema.parse({
    ...article, coherence: 0,
    consistency_reason: "The source is https://example.com/story.",
    informativeness_reason: "Write to desk@example.com for more.",
    coherence_reason: "Call (800) 555-0199 now.",
  });

  expect([row.consistency_reason, row.informativeness_reason, row.coherence_reason]).toEqual([null, null, null]);
  expect([row.consistency, row.informativeness, row.coherence]).toEqual([1, 1, 0]);
});
