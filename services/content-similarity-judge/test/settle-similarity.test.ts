/** Exercise settlement's bounded history, frozen retries and exact returned cohort. */
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify } from "csv-stringify/sync";
import { measureBytes, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { canonicalSimilarityJson, jsonFloat } from "../src/canonical-similarity-json";
import { cutStoryDrawGrid as cutSimilarityGrid } from "@idhazh/common-contracts/story-draw/grid";
import {
  DecisionStrataOutcomes,
  JudgeProbabilityEvidence,
  ScoreDriftBaseline,
  readDiagnostic,
} from "../src/declare-similarity-diagnostics";
import { JudgeFeedback } from "../src/declare-similarity-history";
import {
  DRAW_VERSION,
  JUDGE_DECISION_STRATA,
  POOL_VERSION,
  SAMPLING_VERSION,
  bisectRight,
  type JudgeDecisionStratum,
} from "../src/declare-similarity-preparation";
import { RUNNER_COLUMNS, SimilarityRunnerRowSchema } from "../src/declare-similarity-runner-row";
import { runnerColumns } from "../src/reduce-similarity-night";
import { SIMILARITY_JUDGE_ID } from "../src/declare-similarity-shard";
import { SimilarityThresholdRowSchema, type SimilarityThresholdRow } from "../src/declare-similarity-threshold-row";
import { recipeScorer } from "../src/identify-similarity-score";
import { DRAW_COLUMNS, STRATUM_DRAW_COLUMNS, readPairCsv, similaritySlots } from "../src/read-prepared-pairs";
import { CANARY_FILE, JUDGE_FILE, readSimilarityReviewSettings } from "../src/read-similarity-preparation-settings";
import { loadSimilaritySettlement } from "../src/settle-similarity";
import type { SimilaritySettlementInput } from "../src/settle-similarity";
import { shaText } from "../src/similarity-digests";
import { capturedWrites, PinnedHistory, ROOT, withScratch } from "./similarity-settlement-fixtures";
import { SimilarityPairRowContract, SimilarityPairRowSchema } from "../src/declare-similarity-pair-row";
import { currentPairs, meaningOf } from "../src/select-threshold-evidence";
import { buildSimilarityThresholdRow } from "../src/build-similarity-threshold-row";

const CONFIG = join(ROOT, "config");
const QUIET = "2026-11-28";
type Answer = "YES" | "NO" | "UNCLEAR";
type Pair = readonly [number, Answer | readonly [Answer | null, Answer | null]];
type Cell = SimilaritySettlementInput["cell"];
type Review = Awaited<ReturnType<typeof readSimilarityReviewSettings>>;
type Work = Omit<SimilaritySettlementInput, "save">;
const asCell = (date: string, run_id: string, attempt = 1, shards = 1): Cell =>
  ({ date, run_id, attempt, judge_id: SIMILARITY_JUDGE_ID, git_sha: "0".repeat(40), shard: 0, shards });

test("canary notes follow the retained answer's runner, never a later duplicate", () => {
  const runner = (index: number, notes: boolean) => SimilarityRunnerRowSchema.parse({
    date: "2026-12-20", run_id: "2026-12-20-1", work_part_index: index,
    pairs_dealt: 0, pairs_valid: 0, pairs_agreed: 0, pairs_unreadable: 0, pairs_refused: 0, pairs_abandoned: 0,
    judge_policy_version: "2026-12-21",
    canary_answers: JSON.stringify({ "different-1": ["NO", "UNCLEAR", null, null, 10, index] }),
    canary_reasons: notes ? JSON.stringify({ "different-1": [`Runner ${index}.`, null] }) : null,
  });
  const winner = runner(0, true), later = runner(1, true);
  const merged = runnerColumns([later, winner], 2);
  expect(merged.canary_answers).toBe(winner.canary_answers);
  expect(merged.canary_reasons).toBe(winner.canary_reasons);
  const withoutNotes = runnerColumns([later, runner(0, false)], 2);
  expect(withoutNotes.canary_reasons).toBeNull();
  expect(runnerColumns([], 2).canary_reasons).toBeNull();
});

function rendered(columns: readonly string[], objects: readonly object[]) {
  return stringify([...objects], { header: true, columns: [...columns],
    cast: { boolean: (value: boolean) => value ? "True" : "False" } });
}
function prepare(
  cell: Cell, answers: readonly Pair[], firstIndex: number, config: Review["judge"], lower: number, floor: number,
  options: { legacy?: boolean; oldColumns?: boolean; omit?: number; noReturns?: boolean;
    repeat?: { index: number; identity: number }; pool?: number[]; canaries?: Record<string, Answer>; scorer?: string } = {},
): Work {
  const { date, run_id, attempt, shards } = cell, slots = similaritySlots(cell, false);
  const grid = cutSimilarityGrid(lower, floor, config.draw);
  const preparedLower = options.legacy ? lower : Math.max(lower, grid.lowerAnchor);
  const edges = grid.slices.map(slice => slice.low);
  const groups = grid.slices.map(() => [] as number[]);
  answers.forEach(([score], index) => groups[bisectRight(edges, score) - 1]!.push(index));
  const version = options.oldColumns ? "2026-11-18" : DRAW_VERSION;
  const stratumSet = new Set<string>(STRATUM_DRAW_COLUMNS);
  const columns = options.oldColumns
    ? DRAW_COLUMNS.filter(name => !["rescaled_score", "tokens_in", "tokens_out", "verdict_reason",
      "verdict_swapped_reason"].includes(name) && !stratumSet.has(name))
    : DRAW_COLUMNS;
  const draft = [];
  let dealt = 0;
  const config_versions = canonicalSimilarityJson({ [JUDGE_FILE]: config.version }, false);
  for (const [i, indices] of groups.entries()) {
    const slice = grid.slices[i]!;
    for (const index of indices) {
      const [similarity_score, choice] = answers[index]!;
      const identity = options.repeat?.index === index ? options.repeat.identity : firstIndex + index;
      const [left_url_key, right_url_key] = [
        shaText(`reference-a-${identity}`), shaText(`reference-b-${identity}`),
      ].sort() as [string, string];
      const score = {
        version, date, run_id, work_part_index: dealt++ % shards,
        pair_key: shaText(left_url_key + right_url_key), left_url_key, right_url_key,
        similarity_score, cosine: similarity_score, headline: false, scorer_model: options.scorer ?? "fixture-encoder", cosine_weight: 1,
        bucket: slice.bucket, slice_low: slice.low, slice_high: slice.high, slice_pairs_available: indices.length * 2,
        slice_pairs_judged: indices.length, slice_pairs_usable: null, sampling_chance: null,
        lower_threshold_in_force: preparedLower, upper_threshold_in_force: floor,
        decision_stratum: null, stratum_eligible_count: null, stratum_sampled_count: null,
        stratum_sampling_probability: null, stratum_completed_count: null, stratum_agreed_count: null,
        config_versions,
      };
      const verdictCells = {
        verdict: null, verdict_swapped: null, readings_agree: false, first_token_margin: null,
        judge_model: null, prompt_digest: null, grammar_digest: null, decode_seconds: null,
        tokens_in: null, tokens_out: null, judge_temperature: null, grammar_applied: null,
        first_token_probabilities: null, thinking_spans: null, judge_policy_version: null,
      };
      const verdict = typeof choice === "string" ? choice : choice[0], swapped = typeof choice === "string" ? choice : choice[1];
      draft.push({ index, draw: { ...score, ...verdictCells }, judged: {
        ...score, ...verdictCells, verdict, verdict_swapped: swapped, readings_agree: verdict !== null && verdict === swapped,
        first_token_margin: 0.25, judge_model: "fixture-judge", prompt_digest: "1".repeat(64), grammar_digest: "2".repeat(64),
        decode_seconds: 0.125, tokens_in: 40, tokens_out: 2, judge_temperature: 0,
        grammar_applied: verdict !== null && swapped !== null, thinking_spans: 0, judge_policy_version: DRAW_VERSION,
      } });
    }
  }
  const draw = rendered(columns, draft.map(pair => pair.draw));
  const sampling = options.legacy ? null : canonicalSimilarityJson({
    version: SAMPLING_VERSION, date, run_id, attempt, lower_threshold: jsonFloat(preparedLower), merge_floor: jsonFloat(floor),
    lower_anchor: jsonFloat(grid.lowerAnchor), half_width: jsonFloat(config.draw.thin_band_half_width), pair_budget: config.draw.pair_budget,
    slices: grid.slices.map(slice => ({ bucket: slice.bucket, low: jsonFloat(slice.low), high: jsonFloat(slice.high) })),
    feedback_source: null,
  }, true);
  const pool = !options.pool ? null : JSON.stringify({ version: POOL_VERSION, date, run_id, attempt,
    histogram: { stamp: "3".repeat(64), edges: [-1, 0, 0.8, 0.9, 1], counts: options.pool } });
  const preparedFiles = new Map([[options.legacy ? slots.legacy : slots.draw, Buffer.from(draw)]]);
  if (sampling !== null) preparedFiles.set(slots.sampling, Buffer.from(sampling));
  if (pool !== null) preparedFiles.set(slots.pool, Buffer.from(pool));
  const receipt = Buffer.from(JSON.stringify({ version: "2026-11-05", date, run_id, attempt, shards,
    git_sha: cell.git_sha, judge_id: cell.judge_id, state: "ready",
    files: [...preparedFiles].map(([path, bytes]) => ({ path, ...measureBytes(bytes) })) }));
  const transport: SimilaritySettlementInput["shards"][number][] = [];
  for (let shard = 0; shard < shards; shard++) {
    if (options.noReturns) continue;
    const own = draft.filter(pair => pair.draw.work_part_index === shard);
    const judged = own.filter(pair => pair.index !== options.omit).map(pair => pair.judged);
    const valid = judged.filter(row => row.grammar_applied).length;
    const agreed = judged.filter(row => row.readings_agree);
    const abandoned = own.length - judged.length;
    const canary_answers = shard === 0 && options.canaries ? canonicalSimilarityJson(Object.fromEntries(
      Object.entries(options.canaries).map(([id, word]) => [id, [word, word, jsonFloat(1), jsonFloat(0.5), 10, shard]])), false) : null;
    const runner = rendered(RUNNER_COLUMNS, [{
      date, run_id, work_part_index: shard, version, judge_model: "fixture-judge", prompt_digest: "1".repeat(64),
      grammar_digest: "2".repeat(64), judge_temperature: 0, thinking_spans: 0, judge_policy_version: DRAW_VERSION,
      pairs_dealt: own.length, pairs_valid: valid, pairs_agreed: agreed.length, pairs_unreadable: 0,
      pairs_refused: judged.length - valid, pairs_abandoned: abandoned, pairs_timed_out: options.oldColumns ? null : abandoned,
      disagreement_rate: valid ? (valid - agreed.length) / valid : null,
      unclear_rate: agreed.length ? agreed.filter(row => row.verdict === "UNCLEAR").length / agreed.length : null,
      first_token_margin_median: null, decode_seconds_total: 0.125 * own.length, decode_seconds_max: 0.125, canary_answers,
    }]);
    const verdict = rendered(columns, judged);
    const owner = { ...cell, shard }, output = similaritySlots(owner, false);
    transport.push({ cell: owner, outcome: own.length ? "completed" : "nothing_to_do",
      files: new Map([[output.verdict, Buffer.from(verdict)], [output.runner, Buffer.from(runner)]]) });
  }
  return { cell, trial: false, preparedFiles, preparationReceiptBytes: receipt, preparationHash: measureBytes(receipt).sha256,
    shards: transport };
}

async function nightlySettlement(configRoot: string, history: PinnedHistory) {
  const settlement = await loadSimilaritySettlement({ root: ROOT, configRoot, readLedger: history.read });
  return async (work: Work) => {
    const { writes, save } = capturedWrites();
    expect(await settlement.settle({ ...work, save })).toEqual({ outcome: "completed" });
    history.add(work.cell, writes);
    const pairRows = writes.find(write => write.ledger === "pair-verdicts")!.rows;
    const row = SimilarityThresholdRowSchema.parse(writes.find(write => write.ledger === "threshold-history")?.rows[0]);
    return { pairRows, row };
  };
}

test("settlement follows thresholds from the prepared recipe, not a prior stored-vector scale", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const history = new PinnedHistory(), settle = await nightlySettlement(CONFIG, history);
  const earlier = asCell("2026-12-04", "2026-12-04-9");
  const baseline = (await settle(prepare(earlier, [[0.7, "NO"]], 0, judge, judge.thresholds.lower_start, 0.85))).row;
  const oldFloor = 0.61;
  history.add(earlier, [{ ledger: "threshold-history", rows: [SimilarityThresholdRowSchema.parse({
    ...baseline, lower_threshold_before: oldFloor, lower_threshold_after: oldFloor,
  })] }]);
  history.pack("threshold-history", earlier.date);
  const scorer = recipeScorer({
    recipe_sha256: "a".repeat(64),
    score_sha256: "e".repeat(64),
    encoder: { model_id: "google/embeddinggemma-2", revision: "b".repeat(40), preset_sha256: "c".repeat(64),
      runtime: "transformers-js-onnx-fp32", dimensions: 768, max_tokens: 8192 },
  });
  const next = asCell("2026-12-05", "2026-12-06-10");
  const { row, pairRows } = await settle(prepare(next, [[0.7, "YES"]], 1, judge, judge.thresholds.lower_start, 0.85, { scorer }));
  expect(row).toMatchObject({ scorer_model: scorer, lower_threshold_before: judge.thresholds.lower_start,
    lower_usable_pairs_used: 1 });
  expect(pairRows[0]?.scorer_model).toBe(scorer);
});

test("fitting excludes refused, disagreeing and historical-policy readings", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const settle = await nightlySettlement(CONFIG, new PinnedHistory());
  const cell = asCell("2026-12-10", "2026-12-10-9");
  const { pairRows, row } = await settle(prepare(cell, [[0.7, "YES"]], 0, judge, judge.thresholds.lower_start, 0.85));
  const pair = SimilarityPairRowSchema.parse(pairRows[0]);
  const stamp = meaningOf(pair);
  expect(currentPairs([pair], stamp)).toEqual([pair]);
  for (const invalid of [
    { ...pair, grammar_applied: false },
    { ...pair, verdict: null, verdict_swapped: null },
    { ...pair, verdict_swapped: "NO" as const },
    { ...pair, judge_policy_version: "2026-11-30" },
  ]) expect(currentPairs([invalid], stamp)).toEqual([]);
  const history = SimilarityThresholdRowSchema.parse({
    ...row, judge_policy_version: "2026-11-30",
    lower_curve_intercept: Math.log(judge.thresholds.lower_share_level / (1 - judge.thresholds.lower_share_level))
      - 999 * row.lower_threshold_before,
    lower_curve_steepness: 999, lower_estimate: row.lower_threshold_before, lower_gap: 0,
  });
  const next = { ...pair, date: "2026-12-11", run_id: "2026-12-11-9",
    upper_threshold_in_force: judge.thresholds.upper_start };
  const reviewed = buildSimilarityThresholdRow({
    date: next.date, runId: next.run_id, window: [next], draw: [next], readings: [], shards: 1,
    history: [{ ...history, judge_policy_version: pair.judge_policy_version }, history], versions: pair.config_versions,
    config: { ...judge, thresholds: { ...judge.thresholds, pull_minimum_nights: 1 } },
  });
  expect(reviewed!.lower_pull_centre).toBe(judge.thresholds.pull_start_steepness);
});

const UPPER: Pair[] = [
  [0.791, "NO"], [0.793, "NO"],
  ...Array.from({ length: 7 }, (_, index): Pair => [0.804 + index * 0.0002, "YES"]),
  ...[0.815, 0.825, 0.835, 0.837, 0.845, 0.847, 0.855, 0.865].map((score): Pair => [score, "YES"]),
];
function upperFeedback(row: SimilarityThresholdRow) {
  return readDiagnostic(row.judge_feedback!, JudgeFeedback).upper;
}
test("frozen advice replays the original raw and packed attempts through retries and a quiet repair", async () => {
  // A retry keeps the displaced pair in discovery and repacks it before the first confirmation.
  // A narrower retry must not replace that proof.
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const history = new PinnedHistory();
  const settle = await nightlySettlement(CONFIG, history);
  const older = asCell("2026-11-26", "2026-11-27-8");
  const first = asCell("2026-11-27", "2026-11-28-9");
  const later = asCell(QUIET, "2026-11-29-10");
  const draw = (cell: Cell, rows: Pair[], from: number, options?: Parameters<typeof prepare>[6]) =>
    prepare(cell, rows, from, judge, judge.thresholds.lower_start, 0.85, options);
  const key = ({ date, run_id, attempt }: Cell) => ({ date, run_id, attempt });
  await settle(draw(older, [[0.821, "NO"]], UPPER.length));
  const initial = upperFeedback((await settle(draw(first, [...UPPER, [0.821, ["YES", "NO"]]], 0))).row);
  expect(initial).toMatchObject({ status: "checking", proposal: {
    candidate: 0.83, discovery_attempts: [key(older), key(first)], confirmation_attempts: [],
  } });
  const retry = await settle(draw({ ...first, attempt: 2 }, [[0.835, "NO"]], 100));
  expect(retry.row.pairs_returned).toBe(1);
  expect(upperFeedback(retry.row)).toEqual(initial);
  history.pack("pair-verdicts", older.date);
  history.quiet("threshold-history", QUIET);
  const repair = upperFeedback((await settle(draw(later, [[0.835, "YES"], [0.847, "YES"]], 200))).row);
  expect(repair).toMatchObject({ status: "recommend", proposal: {
    candidate: 0.83, discovery_attempts: [key(older), key(first)], confirmation_attempts: [key(later)],
  } });
  if (initial.status === "hold" || repair.status === "hold") throw new Error("The fixture did not produce a proposal");
  expect(repair.proposal.evidence_sha256).not.toBe(initial.proposal.evidence_sha256);
  const afterRepair = await settle(draw({ ...later, attempt: 2 }, [[0.835, "NO"]], 400));
  expect(upperFeedback(afterRepair.row)).toEqual(repair);
  const lost = await settle(draw({ ...later, attempt: 3 }, [[0.835, "NO"]], 400, { noReturns: true }));
  expect(lost.row).toMatchObject({ sample_status: "measured", pairs_returned: 0, runners_reported: 0,
    canary_kappa: null });
  expect(lost.row).not.toHaveProperty("merge_floor_support");
});

test("mature bounded history moves thresholds and measures the exact returned cohort", async () => withScratch(async scratch => {
  // Covers the pull centre, bounded drift and packed fit.
  const configRoot = join(scratch, "config");
  const config = JSON.parse(await readFile(join(CONFIG, JUDGE_FILE), "utf8"));
  Object.assign(config.thresholds, {
    window_nights: 2, max_window_nights: 3, minimum_usable_pairs: 15, pull_minimum_nights: 2, pull_window_nights: 4,
  });
  Object.assign(config.diagnostics, { score_baseline_days: 2, score_baseline_lookback_days: 4 });
  await mkdir(dirname(join(configRoot, JUDGE_FILE)), { recursive: true });
  await writeFile(join(configRoot, JUDGE_FILE), JSON.stringify(config));
  await writeFile(join(configRoot, CANARY_FILE), await readFile(join(CONFIG, CANARY_FILE)));
  for (const rel of ["cluster-stories/settings.json", "cluster-stories/presets/initial.json"]) {
    await mkdir(dirname(join(configRoot, rel)), { recursive: true });
    await writeFile(join(configRoot, rel), await readFile(join(CONFIG, rel)));
  }
  const settings = await readSimilarityReviewSettings(configRoot);
  const { judge } = settings, history = new PinnedHistory(), oldHistory = new PinnedHistory();
  const settle = await nightlySettlement(configRoot, history);
  const settleWithOldColumns = await nightlySettlement(configRoot, oldHistory);
  const canaries = Object.fromEntries((await settings.readCanaries()).pairs.map(one => [one.id, one.expected]));
  const scores: Pair[] = [
    [0.651, "NO"], [0.659, "NO"], [0.665, "NO"], [0.675, "YES"], [0.682, "YES"], [0.695, "YES"],
    [0.710, "YES"], [0.725, "YES"],
    [0.881, "NO"], [0.891, "NO"], [0.902, "YES"], [0.912, "YES"], [0.922, "NO"], [0.933, "YES"],
    [0.945, "YES"], [0.963, "YES"],
    [0.2, "NO"], [0.4, [null, "YES"]], [0.42, "UNCLEAR"], [0.97, "YES"],
  ];
  let lower = judge.thresholds.lower_start;
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"];
  const reviews: SimilarityThresholdRow[] = [];
  for (const [i, date] of days.entries()) {
    const cell = asCell(date, `2026-12-05-${101 + i}`, 1, i === 3 ? 2 : 1);
    const work = prepare(cell, scores, i * 100, judge, lower, i === 0 ? judge.thresholds.upper_start : 0.85, {
      legacy: i === 0, oldColumns: i === 0, omit: i === 3 ? 6 : undefined,
      repeat: i === 3 ? { index: 13, identity: 213 } : undefined,
      pool: [100 + i, 80 + i * 2, 18, 9 + i], canaries,
    });
    const { row, pairRows } = await settle(work);
    expect((await settleWithOldColumns(work)).row).toEqual(row);
    const oldColumns = {
      lower_move: row.lower_threshold_after - row.lower_threshold_before,
      upper_move: row.upper_threshold_after - row.upper_threshold_before,
      lower_pull_spread: judge.thresholds.pull_spread, upper_pull_spread: judge.thresholds.pull_spread,
      above_upper_pairs_available: 2, above_upper_pairs_usable: 1, above_upper_same_story_estimated: 2,
      below_lower_pairs_available: 2, below_lower_pairs_usable: 1, below_lower_different_story_estimated: 2,
      pairs_timed_out: row.pairs_abandoned, decode_seconds_total: 1, decode_seconds_slowest_runner: 1,
      merge_floor_support: row.draw_sampling === null ? null : canonicalSimilarityJson({
        width: jsonFloat(judge.thresholds.near_threshold_width), first_date: row.date, nights_used: 1,
        usable_below: 1, usable_at_or_above: 1,
      }, false),
    };
    for (const key of Object.keys(oldColumns)) expect(row).not.toHaveProperty(key);
    // Both the null-writing generation and populated older rows normalize to today's row.
    const oldNulls = { ...row, ...Object.fromEntries(Object.keys(oldColumns).map(key => [key, null])) };
    const oldPopulated = { ...row, ...oldColumns };
    expect(SimilarityThresholdRowSchema.parse(row)).toEqual(row);
    expect(SimilarityThresholdRowSchema.parse(oldNulls)).toEqual(row);
    expect(SimilarityThresholdRowSchema.parse(oldPopulated)).toEqual(row);
    expect(SimilarityThresholdRowSchema.safeParse({ ...oldPopulated, lower_mvoe: 0 }).success).toBe(false);
    oldHistory.add(cell, [{ ledger: "threshold-history", rows: [
      // Store unnormalized columns so settlement's raw AND packed readers exercise migration.
      { ...oldPopulated, version: i === 0 ? "2026-11-18" : row.version },
    ] }]);
    if (i === 0) {
      expect(pairRows[0]).toMatchObject({
        version: SimilarityPairRowContract.schemaVersion,
        tokens_in: null,
        tokens_out: null,
        decision_stratum: null,
        stratum_completed_count: null,
        stratum_agreed_count: null,
      });
    }
    if (i === 2) {
      history.pack("threshold-history", date);
      oldHistory.pack("threshold-history", date);
    }
    reviews.push(row);
    lower = row.lower_threshold_after;
  }
  const [first, moved, packed, current] = reviews as [SimilarityThresholdRow, SimilarityThresholdRow, SimilarityThresholdRow, SimilarityThresholdRow];
  expect(first).toMatchObject({
    draw_sampling: null, score_drift_status: "insufficient_baseline",
    lower_held_because: "not_enough_evidence", lower_pull_centre: judge.thresholds.pull_start_steepness,
    decision_strata_outcomes: null, estimated_false_merge_rate: null, estimated_missed_merge_rate: null,
  });
  expect(moved).toMatchObject({ lower_move_limited_by: "far_gap_step", upper_move_limited_by: "far_gap_step" });
  expect(moved.lower_threshold_after).toBeCloseTo(first.lower_threshold_before - judge.thresholds.far_gap_step, 12);
  expect(moved.upper_threshold_after).toBeCloseTo(first.upper_threshold_before + judge.thresholds.far_gap_step, 12);
  // The learned pull starts from config, then uses the median of established prior fits.
  expect(packed.lower_pull_centre).toBe((first.lower_curve_steepness! + moved.lower_curve_steepness!) / 2);
  expect(current).toMatchObject({
    pairs_drawn: 20, pairs_returned: 19, pairs_abandoned: 1, pairs_refused: 1, pairs_agreed: 18,
    canary_kappa: 1, score_drift_status: "measured", judge_probability_status: "measured",
    sample_status: "measured", sample_tp: 6, sample_fp: 3, sample_fn: 4, sample_tn: 4,
  });
  const baseline = readDiagnostic(current.score_drift_baseline!, ScoreDriftBaseline);
  expect(baseline.sources).toEqual([packed, moved].map(row => ({
    date: row.date, run_id: row.run_id, histogram_sha256: shaText(row.score_pool_histogram!),
  })));
  // The packed fit excludes today's reused training pair.
  const cohort = readDiagnostic(current.judge_probability_evidence!, JudgeProbabilityEvidence);
  expect(cohort).toMatchObject({ source_date: packed.date, source_run_id: packed.run_id, pairs: 7, yes: 5 });
  const baselineChance = 12 / 16; // The prior fit used eight scores per night, six YES each.
  expect(current.judge_probability_baseline_brier_score)
    .toBeCloseTo((5 * (1 - baselineChance) ** 2 + 2 * baselineChance ** 2) / 7, 12);
}));

/** The same prepared night with one planted tree question, and shard 0's answer to it. */
function withTreeCase(work: Work, broken: boolean): Work {
  const { date, run_id, attempt, shards } = work.cell, slots = similaritySlots(work.cell, false);
  const tree = Buffer.from(JSON.stringify({ version: "2026-12-27", date, run_id, attempt, shards, cases: [{
    case_id: "planted-copy", task: "same_occurrence", shard: 0, planted_expected: "YES",
    subjects: ["first", "second"].map(role => ({ story_key: shaText(role), day: date, role })),
  }] }));
  const preparedFiles = new Map([...work.preparedFiles, [slots.tree_cases, tree]]);
  const receipt = Buffer.from(JSON.stringify({ ...JSON.parse(work.preparationReceiptBytes!.toString()),
    files: [...preparedFiles].map(([path, bytes]) => ({ path, ...measureBytes(bytes) })) }));
  const answered = broken ? Buffer.from("{") : Buffer.from(JSON.stringify({ version: "2026-12-27", date, run_id, attempt,
    work_part_index: 0, judge_model: "judge-a", readings: [{ case_id: "planted-copy", answer: "YES",
      answer_swapped: "YES", readings_agree: true, prompt_digest: "1".repeat(64), decode_seconds: 30 }] }));
  return { ...work, preparedFiles, preparationReceiptBytes: receipt, preparationHash: measureBytes(receipt).sha256,
    shards: work.shards.map(held => held.cell.shard !== 0 ? held : { ...held,
      files: new Map([...held.files, [similaritySlots(held.cell, false).tree_verdict, answered]]) }) };
}

test("tree answers are filed beside the pair verdicts, and an unreadable tree file costs only the tree", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  for (const broken of [false, true]) {
    const history = new PinnedHistory();
    const settlement = await loadSimilaritySettlement({ root: ROOT, configRoot: CONFIG, readLedger: history.read });
    const cell = asCell("2026-12-04", "2026-12-04-9");
    const { writes, save } = capturedWrites();
    const work = withTreeCase(prepare(cell, [[0.81, "NO"]], 0, judge, judge.thresholds.lower_start, 0.85), broken);
    expect(await settlement.settle({ ...work, save })).toEqual({ outcome: "completed" });
    expect(writes.map(write => write.ledger).sort()).toEqual(broken ? ["pair-verdicts", "threshold-history"]
      : ["pair-verdicts", "threshold-history", "topic-metrics", "topic-tree-verdicts"]);
  }
});

test("a mismatched learned lower threshold does not roll back pair filing", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const stored = new PinnedHistory();
  const settlement = await loadSimilaritySettlement({ root: ROOT, configRoot: CONFIG, readLedger: stored.read });
  const cell = asCell("2026-11-27", "2026-11-28-11");
  const fixture = prepare(cell, [[0.81, "NO"]], 0, judge, judge.thresholds.lower_start - 0.01, 0.85);
  const { writes, save } = capturedWrites();
  const failure = await settlement.settle({ ...fixture, save }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(PreparedWorkRefused);
  expect((failure as Error).message).toContain("prepared lower threshold differs");
  expect(writes).toMatchObject([{
    ledger: "pair-verdicts", rows: [{ version: SimilarityPairRowContract.schemaVersion }],
  }]);
  const refused = prepare(cell, [[0.81, "NO"]], 0, judge, judge.thresholds.lower_start, 0.85);
  const { cell: owner, files, outcome } = refused.shards[0]!;
  const { runner } = similaritySlots(cell, false);
  const foreign = Buffer.from(files.get(runner)!.toString().replace(cell.run_id, "2026-11-28-99"));
  const untouched = capturedWrites();
  await expect(settlement.settle({ ...refused, save: untouched.save, shards: [{
    cell: owner, outcome, files: new Map([...files, [runner, foreign]]),
  }] })).rejects.toBeInstanceOf(PreparedWorkRefused);
  const legacy = prepare(cell, [[0.81, "NO"]], 10, judge, judge.thresholds.lower_start, judge.thresholds.upper_start, { legacy: true });
  const unrelated = prepare(cell, [[0.81, "NO"]], 20, judge, judge.thresholds.lower_start, judge.thresholds.upper_start, { legacy: true });
  await expect(settlement.settle({ ...legacy, save: untouched.save, shards: unrelated.shards }))
    .rejects.toBeInstanceOf(PreparedWorkRefused);
  expect(untouched.writes).toEqual([]);
});

test("a returned pair that carries another publishing score than its draw is refused", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const settlement = await loadSimilaritySettlement({ root: ROOT, configRoot: CONFIG, readLedger: new PinnedHistory().read });
  const cell = asCell("2026-11-27", "2026-11-28-11");
  const work = prepare(cell, [[0.81, "NO"]], 0, judge, judge.thresholds.lower_start, 0.85);
  const { cell: owner, files, outcome } = work.shards[0]!;
  const { verdict } = similaritySlots(owner, false);
  const edited = readPairCsv(files.get(verdict)!).map(row => ({ ...row, rescaled_score: "0.5" }));
  const untouched = capturedWrites();
  await expect(settlement.settle({ ...work, save: untouched.save, shards: [{
    cell: owner, outcome, files: new Map([...files, [verdict, Buffer.from(rendered(DRAW_COLUMNS, edited))]]),
  }] })).rejects.toBeInstanceOf(PreparedWorkRefused);
  expect(untouched.writes).toEqual([]);
});

test("computes cell-weighted Horvitz-Thompson false-merge and missed-merge rates across decision strata", async () => {
  const { judge } = await readSimilarityReviewSettings(CONFIG);
  const history = new PinnedHistory();
  const settle = await nightlySettlement(CONFIG, history);
  const cell = asCell("2026-12-10", "2026-12-11-42", 1, 2);
  const lower = judge.thresholds.lower_start;
  const floor = 0.85;
  const grid = cutSimilarityGrid(lower, floor, judge.draw);
  const edges = grid.slices.map(slice => slice.low);
  const slots = similaritySlots(cell, false);
  const config_versions = canonicalSimilarityJson({ [JUDGE_FILE]: judge.version }, false);

  // Build stratified pairs across two slices with unequal inclusion probabilities:
  // - accepted_merge in upper_thin [0.85, 0.86) (N_cell = 10, sampled = 2: 1 YES, 1 NO -> Y_hat = 5, F_hat = 5)
  // - accepted_merge in fully_similar [0.91, 1.0] (N_cell = 90, sampled = 2: 2 YES, 0 NO -> Y_hat = 90, F_hat = 0)
  // - same_outlet_fold in upper_thin [0.89, 0.90) (N_cell = 10, sampled = 2: 1 YES, 1 NO -> Y_hat = 5, F_hat = 5)
  // - anchor_vetoed in upper_thin [0.87, 0.88) (N_cell = 20, sampled = 2: 0 YES, 2 NO -> Y_hat = 0)
  // - near_floor_rejected in upper_thin [0.81, 0.82) (N_cell = 25, sampled = 1: 1 YES -> Y_hat = 25)
  // Total merged: TP_merged = (5 + 90) + 5 = 100, FP_merged = (5 + 0) + 5 = 10 -> FMR = 10 / 110 = 1/11!
  // Total rejected candidate: FN_cand = 0 + 25 = 25 -> MMR = 25 / (100 + 25) = 25 / 125 = 0.20!
  const specs: { score: number; stratum: JudgeDecisionStratum; verdict: Answer; nCell: number }[] = [
    { score: 0.815, stratum: "near_floor_rejected", verdict: "YES", nCell: 25 },
    { score: 0.855, stratum: "accepted_merge", verdict: "YES", nCell: 10 },
    { score: 0.856, stratum: "accepted_merge", verdict: "NO", nCell: 10 },
    { score: 0.875, stratum: "anchor_vetoed", verdict: "NO", nCell: 20 },
    { score: 0.876, stratum: "anchor_vetoed", verdict: "NO", nCell: 20 },
    { score: 0.895, stratum: "same_outlet_fold", verdict: "YES", nCell: 10 },
    { score: 0.896, stratum: "same_outlet_fold", verdict: "NO", nCell: 10 },
    { score: 0.935, stratum: "accepted_merge", verdict: "YES", nCell: 90 },
    { score: 0.945, stratum: "accepted_merge", verdict: "YES", nCell: 90 },
  ];

  const eligibleByStratum = new Map<JudgeDecisionStratum, number>([
    ["accepted_merge", 100],
    ["title_relaxed_merge", 0],
    ["headline_override", 0],
    ["same_outlet_fold", 10],
    ["anchor_vetoed", 20],
    ["near_floor_rejected", 25],
    ["random_noncandidate", 0],
  ]);
  const sampledByStratum = new Map<JudgeDecisionStratum, number>([
    ["accepted_merge", 4],
    ["title_relaxed_merge", 0],
    ["headline_override", 0],
    ["same_outlet_fold", 2],
    ["anchor_vetoed", 2],
    ["near_floor_rejected", 1],
    ["random_noncandidate", 0],
  ]);

  const bySlice = grid.slices.map(() => [] as (typeof specs[number] & { id: number })[]);
  specs.forEach((spec, id) => {
    const sIdx = bisectRight(edges, spec.score) - 1;
    bySlice[sIdx]!.push({ ...spec, id });
  });

  const slice_strata: { slice_index: number; stratum: JudgeDecisionStratum; eligible_count: number; sampled_count: number }[] = [];
  const draft: { draw: Record<string, unknown>; judged: Record<string, unknown> }[] = [];
  let dealt = 0;

  for (const [sIdx, items] of bySlice.entries()) {
    if (items.length === 0) continue;
    const slice = grid.slices[sIdx]!;
    const stratumInSlice = items[0]!.stratum;
    const nCell = items[0]!.nCell;
    slice_strata.push({
      slice_index: sIdx,
      stratum: stratumInSlice,
      eligible_count: nCell,
      sampled_count: items.length,
    });
    for (const entry of items) {
      const [left_url_key, right_url_key] = [
        shaText(`ht-left-${entry.id}`), shaText(`ht-right-${entry.id}`),
      ].sort() as [string, string];
      const eligible = eligibleByStratum.get(entry.stratum)!;
      const sampled = sampledByStratum.get(entry.stratum)!;
      const baseRow = {
        version: DRAW_VERSION,
        date: cell.date,
        run_id: cell.run_id,
        work_part_index: dealt++ % cell.shards,
        pair_key: shaText(left_url_key + right_url_key),
        left_url_key,
        right_url_key,
        similarity_score: entry.score,
        cosine: entry.score,
        headline: false,
        scorer_model: "fixture-encoder",
        cosine_weight: 1,
        bucket: slice.bucket,
        slice_low: slice.low,
        slice_high: slice.high,
        slice_pairs_available: nCell,
        slice_pairs_judged: items.length,
        slice_pairs_usable: null,
        sampling_chance: null,
        lower_threshold_in_force: Math.max(lower, grid.lowerAnchor),
        upper_threshold_in_force: floor,
        decision_stratum: entry.stratum,
        stratum_eligible_count: eligible,
        stratum_sampled_count: sampled,
        stratum_sampling_probability: sampled / eligible,
        stratum_completed_count: null,
        stratum_agreed_count: null,
        config_versions,
      };
      const emptyVerdict = {
        verdict: null, verdict_swapped: null, readings_agree: false, first_token_margin: null,
        judge_model: null, prompt_digest: null, grammar_digest: null, decode_seconds: null,
        tokens_in: null, tokens_out: null, judge_temperature: null, grammar_applied: null,
        first_token_probabilities: null, thinking_spans: null, judge_policy_version: null,
      };
      draft.push({
        draw: { ...baseRow, ...emptyVerdict },
        judged: {
          ...baseRow,
          ...emptyVerdict,
          verdict: entry.verdict,
          verdict_swapped: entry.verdict,
          readings_agree: true,
          judge_model: "fixture-judge",
          prompt_digest: "1".repeat(64),
          grammar_digest: "2".repeat(64),
          decode_seconds: 0.2,
          tokens_in: 50,
          tokens_out: 4,
          judge_temperature: 0,
          grammar_applied: true,
          thinking_spans: 1,
          judge_policy_version: "2026-12-10",
        },
      });
    }
  }

  const decision_strata = JUDGE_DECISION_STRATA.map(stratum => {
    const eligible = eligibleByStratum.get(stratum)!;
    const sampled = sampledByStratum.get(stratum)!;
    return {
      stratum,
      eligible_count: eligible,
      sampled_count: sampled,
      sampling_probability: jsonFloat(eligible === 0 ? 0 : sampled / eligible),
    };
  });

  const drawCsv = rendered(DRAW_COLUMNS, draft.map(item => item.draw));
  const samplingBytes = canonicalSimilarityJson({
    version: SAMPLING_VERSION,
    date: cell.date,
    run_id: cell.run_id,
    attempt: cell.attempt,
    lower_threshold: jsonFloat(Math.max(lower, grid.lowerAnchor)),
    merge_floor: jsonFloat(floor),
    lower_anchor: jsonFloat(grid.lowerAnchor),
    half_width: jsonFloat(judge.draw.thin_band_half_width),
    pair_budget: judge.draw.pair_budget,
    slices: grid.slices.map(slice => ({ bucket: slice.bucket, low: jsonFloat(slice.low), high: jsonFloat(slice.high) })),
    feedback_source: null,
  }, true);
  const poolBytes = canonicalSimilarityJson({
    version: POOL_VERSION,
    date: cell.date,
    run_id: cell.run_id,
    attempt: cell.attempt,
    histogram: { stamp: "3".repeat(64), edges: [-1, 0, 0.8, 0.9, 1], counts: [0, 0, 5, 4] },
    decision_strata,
    slice_strata,
  }, true);

  const preparedFiles = new Map([
    [slots.draw, Buffer.from(drawCsv)],
    [slots.sampling, Buffer.from(samplingBytes)],
    [slots.pool, Buffer.from(poolBytes)],
  ]);
  const receipt = Buffer.from(JSON.stringify({
    version: "2026-11-05",
    date: cell.date,
    run_id: cell.run_id,
    attempt: cell.attempt,
    shards: cell.shards,
    git_sha: cell.git_sha,
    judge_id: cell.judge_id,
    state: "ready",
    files: [...preparedFiles].map(([path, bytes]) => ({ path, ...measureBytes(bytes) })),
  }));

  const shards: SimilaritySettlementInput["shards"][number][] = [];
  for (let shard = 0; shard < cell.shards; shard++) {
    const own = draft.filter(item => item.draw.work_part_index === shard).map(item => item.judged);
    const runner = rendered(RUNNER_COLUMNS, [{
      date: cell.date, run_id: cell.run_id, work_part_index: shard, version: "2026-12-10",
      judge_model: "fixture-judge", prompt_digest: "1".repeat(64), grammar_digest: "2".repeat(64),
      judge_temperature: 0, thinking_spans: 1, judge_policy_version: "2026-12-10",
      pairs_dealt: own.length, pairs_valid: own.length, pairs_agreed: own.length, pairs_unreadable: 0,
      pairs_refused: 0, pairs_abandoned: 0, pairs_timed_out: 0, disagreement_rate: 0, unclear_rate: 0,
      first_token_margin_median: null, decode_seconds_total: 0.2 * own.length, decode_seconds_max: 0.2, canary_answers: null,
    }]);
    const verdict = rendered(DRAW_COLUMNS, own);
    const owner = { ...cell, shard };
    const out = similaritySlots(owner, false);
    shards.push({
      cell: owner,
      outcome: "completed",
      files: new Map([[out.verdict, Buffer.from(verdict)], [out.runner, Buffer.from(runner)]]),
    });
  }

  const { pairRows, row } = await settle({
    cell,
    trial: false,
    preparedFiles,
    preparationReceiptBytes: receipt,
    preparationHash: measureBytes(receipt).sha256,
    shards,
  });

  // Every filed pair row records exact stratum_completed_count and stratum_agreed_count.
  const acceptedRows = pairRows.filter(r => r.decision_stratum === "accepted_merge");
  expect(acceptedRows).toHaveLength(4);
  expect(acceptedRows[0]).toMatchObject({
    stratum_eligible_count: 100,
    stratum_sampled_count: 4,
    stratum_completed_count: 4,
    stratum_agreed_count: 4,
  });

  // Cell-weighted HT: FMR = 10 / 110 = 1/11 (not flat 1/4 = 0.25!), MMR = 25 / 125 = 0.20.
  expect(row.estimated_false_merge_rate).toBeCloseTo(10 / 110, 12);
  expect(row.estimated_missed_merge_rate).toBeCloseTo(25 / 125, 12);

  const outcomes = readDiagnostic(row.decision_strata_outcomes!, DecisionStrataOutcomes);
  const accOutcome = outcomes.strata.find(s => s.stratum === "accepted_merge")!;
  expect(accOutcome).toMatchObject({
    eligible_count: 100,
    sampled_count: 4,
    completed_count: 4,
    agreed_count: 4,
    yes: 3,
    no: 1,
  });
  expect(accOutcome.estimated_yes_rate).toBeCloseTo(0.95, 12);
});
