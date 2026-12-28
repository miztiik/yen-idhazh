/** Draw and filed pairs use one CSV shape, including bounded cosine rounding noise. */
import { expect, test } from "bun:test";
import { stringify } from "csv-stringify/sync";
import { DRAW_COLUMNS, STRATUM_DRAW_COLUMNS, readPairCsv } from "../src/read-prepared-pairs";
import { SimilarityPairRowSchema, readSimilarityPairRows } from "../src/declare-similarity-pair-row";
import { ScorePoolSchema } from "../src/declare-similarity-preparation";

const fixtures = new URL("../../../tests/fixtures/contracts/", import.meta.url);
const fixture = await Bun.file(new URL(
  "story-similarity-pair-verdict/a-judged-pair-with-its-slice-and-chance.json", fixtures,
)).json();
const csv = (row: object, columns: readonly string[] = DRAW_COLUMNS) => Buffer.from(stringify([row], {
  header: true, columns: [...columns], cast: { boolean: value => value ? "True" : "False" },
}));

test("the scratch draw and the filed pair round-trip every declared CSV cell", () => {
  const filed = SimilarityPairRowSchema.parse({ ...fixture, rescaled_score: 0.6912 });
  const empty = {
    slice_pairs_usable: null, sampling_chance: null, decision_stratum: null, stratum_eligible_count: null,
    stratum_sampled_count: null, stratum_sampling_probability: null, stratum_completed_count: null,
    stratum_agreed_count: null, verdict: null, verdict_swapped: null, verdict_reason: null,
    verdict_swapped_reason: null, first_token_margin: null, judge_model: null, prompt_digest: null,
    grammar_digest: null, decode_seconds: null, tokens_in: null, tokens_out: null, judge_temperature: null,
    grammar_applied: null, first_token_probabilities: null, thinking_spans: null, judge_policy_version: null,
  };
  const draw = SimilarityPairRowSchema.parse({ ...filed, ...empty, readings_agree: false });
  for (const row of [filed, draw]) {
    const bytes = csv(row);
    expect(readSimilarityPairRows(bytes)).toEqual([row]);
    expect(Object.keys(readPairCsv(bytes, true)[0]!)).toEqual([...DRAW_COLUMNS]);
  }
  const cells = readPairCsv(csv(draw), true)[0]!;
  expect(Object.entries(cells).filter(([, cell]) => cell === "").map(([name]) => name).sort()).toEqual(Object.keys(empty).sort());
  expect(readPairCsv(csv(filed), true)[0]!.config_versions).toBe(filed.config_versions);
});

test("headers written before a column existed still read it as empty", () => {
  const filed = SimilarityPairRowSchema.parse({ ...fixture, rescaled_score: 0.6912 });
  const beforeScore = DRAW_COLUMNS.filter(name => name !== "rescaled_score");
  const beforeReason = beforeScore.filter(name => name !== "verdict_reason" && name !== "verdict_swapped_reason");
  const stratum: ReadonlySet<string> = new Set(STRATUM_DRAW_COLUMNS);
  const beforeStratum = beforeReason.filter(name => !stratum.has(name));
  const beforeTokens = beforeStratum.filter(name => name !== "tokens_in" && name !== "tokens_out");
  for (const columns of [beforeScore, beforeReason, beforeStratum, beforeTokens]) {
    expect(readSimilarityPairRows(csv(filed, columns))).toEqual([{ ...filed, rescaled_score: null }]);
  }
  expect(() => readPairCsv(csv(filed, beforeTokens))).toThrow("unexpected field set");
});

for (const [edge, bucket, slice_low, slice_high] of [
  [1.0000000000000002, "fully_similar", 0.99, 1],
  [-1.0000000000000002, "fully_dissimilar", -1, 0.7],
] as const) {
  test(`CSV folds floating cosine noise at ${Math.sign(edge)} but refuses a real range excess`, () => {
    const row = { ...fixture, bucket, slice_low, slice_high, cosine: edge, similarity_score: edge };
    const [admitted] = readSimilarityPairRows(csv(row));
    expect([admitted!.cosine, admitted!.similarity_score]).toEqual([Math.sign(edge), Math.sign(edge)]);
    expect(() => readSimilarityPairRows(csv({ ...row, cosine: edge * 1.001, similarity_score: edge * 1.001 }))).toThrow();
  });
}

test("the authentic score-pool transport preserves histogram counts and refuses an invalid attempt", async () => {
  const raw = await Bun.file(new URL("story-similarity-score-pool/small-pool.json", fixtures)).json();
  expect(ScorePoolSchema.parse(raw).histogram.counts).toEqual(raw.histogram.counts);
  expect(ScorePoolSchema.safeParse({ ...raw, attempt: 0 }).success).toBe(false);
  expect(ScorePoolSchema.safeParse({ ...raw, histogram: { ...raw.histogram, counts: [3] } }).success).toBe(false);
  expect(ScorePoolSchema.safeParse({ ...raw, histogram: { ...raw.histogram, edges: [-1, -1, 1] } }).success).toBe(false);
});
