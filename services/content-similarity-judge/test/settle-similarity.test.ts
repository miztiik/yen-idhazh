/** Exercise settlement's bounded history, frozen retries and exact returned cohort. */
import { expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { stringify } from "csv-stringify/sync";
import { measureBytes, PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { canonicalSimilarityJson, jsonFloat } from "../src/canonical-similarity-json";
import { cutStoryDrawGrid as cutSimilarityGrid } from "@idhazh/common-contracts/story-draw/grid";
import { JudgeProbabilityEvidence, ScoreDriftBaseline, readDiagnostic } from "../src/declare-similarity-diagnostics";
import { JudgeFeedback } from "../src/declare-similarity-history";
import { DRAW_VERSION, POOL_VERSION, SAMPLING_VERSION, bisectRight } from "../src/declare-similarity-preparation";
import { RUNNER_COLUMNS } from "../src/declare-similarity-runner-row";
import { SIMILARITY_JUDGE_ID } from "../src/declare-similarity-shard";
import { SimilarityThresholdRowSchema, type SimilarityThresholdRow } from "../src/declare-similarity-threshold-row";
import { recipeScorer } from "../src/identify-similarity-score";
import { DRAW_COLUMNS, similaritySlots } from "../src/read-prepared-pairs";
import { CANARY_FILE, JUDGE_FILE, readSimilarityReviewSettings } from "../src/read-similarity-preparation-settings";
import { loadSimilaritySettlement } from "../src/settle-similarity";
import type { SimilaritySettlementInput } from "../src/settle-similarity";
import { shaText } from "../src/similarity-digests";
import { capturedWrites, PinnedHistory, ROOT, withScratch } from "./similarity-settlement-fixtures";
import { SimilarityPairRowSchema } from "../src/declare-similarity-pair-row";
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
  const columns = options.oldColumns ? DRAW_COLUMNS.filter(name => name !== "tokens_in" && name !== "tokens_out") : DRAW_COLUMNS;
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
        lower_threshold_in_force: preparedLower, upper_threshold_in_force: floor, config_versions,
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
  // The retry case in test_similarity_threshold_advice.py keeps the displaced pair in discovery
  // and repacks it before the first confirmation. A narrower retry must not replace that proof.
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
    merge_floor_support: null, canary_kappa: null });
});

test("mature bounded history moves thresholds and measures the exact returned cohort", async () => withScratch(async scratch => {
  // Paired with test_review_thresholds.py's pull-centre case and
  // test_review_thresholds_stage.py's bounded drift and packed-fit cases.
  const configRoot = join(scratch, "config");
  const config = JSON.parse(await readFile(join(CONFIG, JUDGE_FILE), "utf8"));
  Object.assign(config.thresholds, {
    window_nights: 2, max_window_nights: 3, minimum_usable_pairs: 15, pull_minimum_nights: 2, pull_window_nights: 4,
  });
  Object.assign(config.diagnostics, { score_baseline_days: 2, score_baseline_lookback_days: 4 });
  await mkdir(dirname(join(configRoot, JUDGE_FILE)), { recursive: true });
  await writeFile(join(configRoot, JUDGE_FILE), JSON.stringify(config));
  await writeFile(join(configRoot, CANARY_FILE), await readFile(join(CONFIG, CANARY_FILE)));
  const settings = await readSimilarityReviewSettings(configRoot);
  const { judge } = settings, history = new PinnedHistory();
  const settle = await nightlySettlement(configRoot, history);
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
    const { row, pairRows } = await settle(prepare(cell, scores, i * 100, judge, lower, i === 0 ? judge.thresholds.upper_start : 0.85, {
      legacy: i === 0, oldColumns: i === 0, omit: i === 3 ? 6 : undefined,
      repeat: i === 3 ? { index: 13, identity: 213 } : undefined,
      pool: [100 + i, 80 + i * 2, 18, 9 + i], canaries,
    }));
    if (i === 0) expect(pairRows[0]).toMatchObject({ version: "2026-11-18", tokens_in: null, tokens_out: null });
    if (i === 2) history.pack("threshold-history", date);
    reviews.push(row);
    lower = row.lower_threshold_after;
  }
  const [first, moved, packed, current] = reviews as [SimilarityThresholdRow, SimilarityThresholdRow, SimilarityThresholdRow, SimilarityThresholdRow];
  expect(first).toMatchObject({
    draw_sampling: null, pairs_timed_out: null, score_drift_status: "insufficient_baseline",
    lower_held_because: "not_enough_evidence", lower_pull_centre: judge.thresholds.pull_start_steepness,
  });
  expect(moved).toMatchObject({ lower_move_limited_by: "far_gap_step", upper_move_limited_by: "far_gap_step" });
  expect(moved.lower_threshold_after).toBeCloseTo(first.lower_threshold_before - judge.thresholds.far_gap_step, 12);
  expect(moved.upper_threshold_after).toBeCloseTo(first.upper_threshold_before + judge.thresholds.far_gap_step, 12);
  // The learned pull starts from config, then uses the median of established prior fits.
  expect(packed.lower_pull_centre).toBe((first.lower_curve_steepness! + moved.lower_curve_steepness!) / 2);
  expect(current).toMatchObject({
    pairs_drawn: 20, pairs_returned: 19, pairs_abandoned: 1, pairs_timed_out: 1, pairs_refused: 1, pairs_agreed: 18,
    canary_kappa: 1, score_drift_status: "measured", judge_probability_status: "measured",
    sample_status: "measured", sample_tp: 6, sample_fp: 3, sample_fn: 4, sample_tn: 4,
  });
  const baseline = readDiagnostic(current.score_drift_baseline!, ScoreDriftBaseline);
  expect(baseline.sources).toEqual([packed, moved].map(row => ({
    date: row.date, run_id: row.run_id, histogram_sha256: shaText(row.score_pool_histogram!),
  })));
  // As in test_review_thresholds_stage.py's packed-fit case, today's reused training pair is excluded.
  const cohort = readDiagnostic(current.judge_probability_evidence!, JudgeProbabilityEvidence);
  expect(cohort).toMatchObject({ source_date: packed.date, source_run_id: packed.run_id, pairs: 7, yes: 5 });
  const baselineChance = 12 / 16; // The prior fit used eight scores per night, six YES each.
  expect(current.judge_probability_baseline_brier_score)
    .toBeCloseTo((5 * (1 - baselineChance) ** 2 + 2 * baselineChance ** 2) / 7, 12);
}));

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
  expect(writes.map(write => write.ledger)).toEqual(["pair-verdicts"]);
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
