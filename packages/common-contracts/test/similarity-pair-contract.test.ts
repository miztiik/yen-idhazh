/** Refuse pair rows whose own identity, scoring terms, slice or judge cells disagree. */
import { expect, test } from "bun:test";
import { SimilarityPairRowSchema } from "../src/similarity-judge/pair-row";
import { admitSimilarityJudgeRow } from "../src/similarity-judge/admit-row";
import { cleanReason, ReasonText } from "../src/similarity-judge/reasons";

const fixture = await Bun.file(new URL(
  "../../../tests/fixtures/contracts/story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json",
  import.meta.url,
)).json();
const pair = () => SimilarityPairRowSchema.parse(fixture);
const refused = (changes: Record<string, unknown>) =>
  expect(SimilarityPairRowSchema.safeParse({ ...pair(), ...changes }).success).toBe(false);

test("the authentic historical pair retains token diagnostics and defaults unrecorded cells to null", () => {
  const row = admitSimilarityJudgeRow("pair-verdicts", fixture,
    { mode: "stored", date: fixture.date, run_id: fixture.run_id, attempt: 1 });
  expect(row.first_token_margin).toBe(fixture.first_token_margin);
  expect(row.first_token_probabilities).toBe(fixture.first_token_probabilities);
  expect([row.tokens_in, row.tokens_out, row.verdict_reason, row.verdict_swapped_reason, row.rescaled_score])
    .toEqual([null, null, null, null, null]);
});

test("slice bounds, threshold order, counts and sampling chance must describe the scored pair", () => {
  for (const changes of [
    { slice_low: 0.74, slice_high: 0.73 }, { slice_low: 0.74, slice_high: 0.8 },
    { slice_low: NaN }, { lower_threshold_in_force: 0.93, upper_threshold_in_force: 0.7 },
    { bucket: "fully_dissimilar", slice_low: -1, slice_high: 0.74 },
    { bucket: "fully_similar", slice_low: 0.73, slice_high: 1 },
    { sampling_chance: 1.2 }, { sampling_chance: 0.5 }, { sampling_chance: null },
    { slice_pairs_usable: 7, sampling_chance: 7 / 31 }, { slice_pairs_judged: 32 },
  ]) refused(changes);
  const zero = { slice_pairs_usable: 0, sampling_chance: 0 };
  expect(SimilarityPairRowSchema.parse({ ...pair(), ...zero, verdict_swapped: "YES", readings_agree: false })
    .sampling_chance).toBe(0);
  refused(zero);
});

test("pair keys, URL order and scores are recomputed from the row, not trusted claims", () => {
  const row = pair();
  for (const changes of [
    { pair_key: "0".repeat(64) }, { similarity_score: 0.74 }, { headline: true },
    { left_url_key: row.right_url_key, right_url_key: row.left_url_key },
  ]) refused(changes);
});

test("publishing's score sits beside the plain similarity, and a shared headline scores 1 on both", () => {
  expect(SimilarityPairRowSchema.parse({ ...pair(), rescaled_score: 0.69 }).rescaled_score).toBe(0.69);
  refused({ rescaled_score: 1.2 });
  const headline = { headline: true, similarity_score: 1, bucket: "upper_thin", slice_low: 0.99, slice_high: 1 };
  expect(SimilarityPairRowSchema.parse({ ...pair(), ...headline, rescaled_score: 1 }).rescaled_score).toBe(1);
  refused({ ...headline, rescaled_score: 0.9 });
});

test("judge identity, grammar, agreement and paired token costs move together", () => {
  for (const changes of [
    { grammar_digest: null }, { judge_policy_version: null }, { grammar_applied: false },
    { grammar_applied: null }, { readings_agree: false }, { tokens_in: 80 }, { verdict_swapped: "YES" },
  ]) refused(changes);
  const draw = {
    ...pair(), verdict: null, verdict_swapped: null, readings_agree: false, grammar_applied: null,
    first_token_margin: null, first_token_probabilities: null, judge_model: null,
    prompt_digest: null, grammar_digest: null, judge_policy_version: null,
    slice_pairs_usable: null, sampling_chance: null,
  };
  expect(SimilarityPairRowSchema.parse(draw).judge_model).toBeNull();
  expect(SimilarityPairRowSchema.safeParse({ ...draw, verdict: "NO" }).success).toBe(false);
  expect(SimilarityPairRowSchema.safeParse({ ...draw, grammar_applied: false }).success).toBe(false);
  const unreadable = SimilarityPairRowSchema.parse({
    ...pair(), verdict: null, verdict_swapped: null, readings_agree: false,
    grammar_applied: false, first_token_margin: null,
  });
  expect(unreadable.judge_model).not.toBeNull();
  expect(unreadable.verdict).toBeNull();
});

test("config revisions stay one canonical object of relative paths and date stamps", () => {
  for (const config_versions of [
    "not json", '["judges/content-similarity-judge.json"]', "{}",
    '{"judges/content-similarity-judge.json": "2026-11-18"}',
    '{"b.json":"2026-11-18","a.json":"2026-11-18"}',
    '{"judges/content-similarity-judge.json":"20261118"}',
    '{"C:\\\\config\\\\judge.json":"2026-11-18"}',
    '{"judges/content-similarity-judge.json":"2026-11-18"}\n',
  ]) refused({ config_versions });
  const config_versions = '{"judges/content-similarity-canaries.json":"2026-11-20","judges/content-similarity-judge.json":"2026-11-18"}';
  const row = SimilarityPairRowSchema.parse({ ...pair(), config_versions });
  expect(row.config_versions).toBe(config_versions);
  expect(Object.keys(row)).toEqual(Object.keys(pair()));
});

test("a model's reason is spelled in printable ASCII, and another script shows as question marks", () => {
  const typography = " It\u2019s the \u201csame\u201d fire \u2014 5\u20137 hurt\u00a0on\u3000Mon\u00adday, caf\u00e9\u200b\u2026\n";
  const cleaned = cleanReason(typography, 140);
  expect(cleaned).toEqual({ reason: 'It\'s the "same" fire - 5-7 hurt on Monday, cafe...',
    reason_cleaned: true, reason_other_characters: false });
  expect(ReasonText.safeParse(cleaned.reason).success).toBe(true);
  expect(cleanReason("Same \u5730\u9707 toll\u2033 \u22122", 140))
    .toEqual({ reason: "Same ?? toll'' -2", reason_cleaned: true, reason_other_characters: true });
  for (const [raw, maxChars, reason, reason_cleaned] of [
    ["Same fire.", 140, "Same fire.", false], ["", 140, "", false], [" \t", 140, "", true],
    [undefined, 140, "", false], [3, 140, "", true], ["Cut here", 4, "Cut", true],
  ] as const) {
    expect(cleanReason(raw, maxChars)).toEqual({ reason, reason_cleaned, reason_other_characters: false });
  }
});
