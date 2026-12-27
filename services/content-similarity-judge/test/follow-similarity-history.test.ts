/** A draw follows compatible held evidence from its latest prior digest, not future attempts. */
import { expect, test } from "bun:test";
import { canonicalSimilarityJson } from "../src/canonical-similarity-json";
import type { CouncilLedgerRead, JudgeMeaning } from "../src/declare-similarity-history";
import { DrawSamplingSchema } from "../src/declare-similarity-preparation";
import { followSimilarityHistory, similarityFeedback } from "../src/follow-similarity-history";
import { recipeScorer } from "../src/identify-similarity-score";
import { shaText } from "../src/similarity-digests";
import { similaritySamplingBytes } from "../src/write-similarity-preparation-bytes";

test("a prior held interval steers only with complete and comparable evidence", async () => {
  const prior = { date: "2026-12-05", run_id: "2026-12-07-9", attempt: 2 };
  const interval = { bucket: "upper_thin", low: 0.79, high: 0.91 } as const;
  const source = DrawSamplingSchema.parse({
    ...prior, version: "2026-11-29", merge_floor: 0.85, lower_anchor: 0.7, lower_threshold: 0.7,
    half_width: 0.06, pair_budget: 18, slices: [
      { bucket: "fully_dissimilar", low: -1, high: 0.64 }, { bucket: "lower_thin", low: 0.64, high: 0.76 },
      { bucket: "middle_coarse", low: 0.76, high: 0.79 }, interval, { bucket: "fully_similar", low: 0.91, high: 1 },
    ],
  });

  const current = { ...source, date: "2026-12-06", run_id: "2026-12-07-10", attempt: 1 };
  const tuning = { lower_start: 0.7, upper_start: 0.93, lower_share_level: 0.25, upper_share_level: 0.9 };
  const meaning: JudgeMeaning = {
    judge_model: "judge", scorer_model: "encoder", cosine_weight: 1,
    prompt_digest: shaText("prompt"), grammar_digest: shaText("grammar"), judge_policy_version: "2026-11-30",
    judge_temperature: 0,
  };
  const { judge_temperature, ...meaning_stamp } = meaning;
  const row = { ...prior, row: {
    version: "2026-11-30", date: prior.date, run_id: prior.run_id, lower_threshold_after: 0.7, upper_threshold_after: 0.93,
    draw_sampling: similaritySamplingBytes(source).toString("utf8").replace(/\s/g, ""),
    judge_feedback: canonicalSimilarityJson({
      version: "2026-11-29", meaning_stamp, judge_temperature,
      lower: { status: "hold", reason: "agreed", reference: 0.7, target_yes_share: 0.25,
        unresolved_interval: null, evidence_attempts: [prior] },
      upper: { status: "hold", reason: "too_few_pairs", reference: 0.85, target_yes_share: 0.9,
        unresolved_interval: interval, evidence_attempts: [prior] },
    }, false),
  } };
  const read: CouncilLedgerRead = async (name, dates) => {
    if (name !== "threshold-history") throw new Error("Draws must read threshold history");
    return { complete: true, rows: dates.includes(prior.date) ? [row] : [] };
  };
  const history = await followSimilarityHistory(read, current.date, 2);
  expect(await similarityFeedback(history, current, tuning, async () => meaning))
    .toEqual({ source: prior, gaps: [[interval, 0.85]] });
  expect(await similarityFeedback(history, { ...current, run_id: "2026-12-07-8" }, tuning, async () => meaning))
    .toBeUndefined();
  expect(await similarityFeedback({ ...history, complete: false }, current, tuning, async () => meaning)).toBeUndefined();
  expect(await similarityFeedback(history, current, tuning, async () => ({ ...meaning, grammar_digest: shaText("revised") })))
    .toBeUndefined();
});

test("a newer old-scale threshold and another score identity cannot seed a cluster draw", async () => {
  const encoder = {
    model_id: "google/embeddinggemma-2", revision: "b".repeat(40), preset_sha256: "c".repeat(64),
    runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 8192,
  } as const;
  const recipe = { recipe_sha256: "a".repeat(64), score_sha256: "e".repeat(64), encoder };
  const scorer = recipeScorer(recipe);
  const record = (date: string, scorer_model: string, lower_threshold_after: number) => ({
    date, run_id: `${date}-1`, attempt: 1,
    row: { date, run_id: `${date}-1`, scorer_model, version: "2026-11-30", lower_threshold_after, upper_threshold_after: 0.94 },
  });
  const compatible = record("2026-12-03", scorer, 0.71);
  const foreign = [
    record("2026-12-04", "all-minilm-l6-v2-quantized", 0.62),
    record("2026-12-05", recipeScorer({ ...recipe, score_sha256: "d".repeat(64) }), 0.65),
  ];
  const read = (rows: ReturnType<typeof record>[]): CouncilLedgerRead => async () => ({ rows, complete: true });
  expect((await followSimilarityHistory(read(foreign), "2026-12-06", 3, scorer)).latest).toBeUndefined();
  expect((await followSimilarityHistory(read([compatible, ...foreign]), "2026-12-06", 3, scorer)).latest?.lower).toBe(0.71);
});
