/** Verify offline threshold-advice replay across raw attempts, same-date retries, and compacted days. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { COMPACT_INDEX_VERSION, type WriterIdentity } from "@idhazh/common-contracts";
import { createUnitId, persistCompactLedger, persistLedger, type LedgerRowContract } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { canonicalSimilarityJson, jsonFloat } from "../src/canonical-similarity-json";
import {
  SimilarityPairRowContract,
  SimilarityPairRowSchema,
  type SimilarityPairRow,
} from "../src/declare-similarity-pair-row";
import { DRAW_VERSION } from "../src/declare-similarity-preparation";
import {
  prefixBound,
  SimilarityThresholdRowSchema,
  type SimilarityThresholdRow,
} from "../src/declare-similarity-threshold-row";
import { DEFAULT_CONFIG_DIR, REPO_ROOT } from "../src/freeze-similarity-evaluation";
import { JUDGE_FILE, readSimilarityReviewSettings, type ReviewJudgeKnobs } from "../src/read-similarity-preparation-settings";
import {
  parseReplayAttempt,
  readSavedReviews,
  replaySavedReviews,
  runReplayThresholdAdviceCli,
  type AdviceReplay,
  type ReplayAttempt,
} from "../src/replay-threshold-advice-cli";
import { shaText } from "../src/similarity-digests";

const FIRST = "2026-11-27";
const LATER = "2026-11-28";
const UPPER_SCORES: readonly (readonly [number, "YES" | "NO"])[] = [
  [0.791, "NO"],
  [0.793, "NO"],
  ...Array.from({ length: 7 }, (_, i) => [0.804 + i * 0.0002, "YES"] as const),
  ...[0.815, 0.825, 0.835, 0.837, 0.845, 0.847, 0.855, 0.865].map(s => [s, "YES"] as const),
];

function buildPairRows(
  key: ReplayAttempt,
  pairs: readonly (readonly [number, "YES" | "NO"])[],
  firstIndex: number,
  config: ReviewJudgeKnobs,
  version = DRAW_VERSION,
): SimilarityPairRow[] {
  const configVersions = canonicalSimilarityJson({ [JUDGE_FILE]: config.version }, false);
  return pairs.map(([score, verdict], idx) => {
    const id = firstIndex + idx;
    const [leftKey, rightKey] = [
      shaText(`replay-left-${id}`),
      shaText(`replay-right-${id}`),
    ].sort() as [string, string];
    return SimilarityPairRowSchema.parse({
      version,
      date: key.date,
      run_id: key.run_id,
      work_part_index: 0,
      pair_key: shaText(leftKey + rightKey),
      left_url_key: leftKey,
      right_url_key: rightKey,
      similarity_score: score,
      cosine: score,
      headline: false,
      scorer_model: "fixture-encoder",
      cosine_weight: 1,
      bucket: "upper_thin",
      slice_low: 0.78,
      slice_high: 0.90,
      slice_pairs_available: pairs.length * 2,
      slice_pairs_judged: pairs.length,
      slice_pairs_usable: pairs.length,
      sampling_chance: 0.5,
      lower_threshold_in_force: 0.64,
      upper_threshold_in_force: 0.92,
      verdict,
      verdict_swapped: verdict,
      readings_agree: true,
      first_token_margin: null,
      judge_model: "fixture-judge",
      prompt_digest: "1".repeat(64),
      grammar_digest: "2".repeat(64),
      decode_seconds: 0.1,
      tokens_in: 20,
      tokens_out: 2,
      judge_temperature: 0,
      grammar_applied: true,
      first_token_probabilities: null,
      thinking_spans: 1,
      judge_policy_version: version,
      config_versions: configVersions,
    });
  });
}

function buildHeldThresholdRow(
  key: ReplayAttempt,
  pairRows: readonly SimilarityPairRow[],
  config: ReviewJudgeKnobs,
  version = DRAW_VERSION,
): SimilarityThresholdRow {
  const returnedCount = pairRows.length;
  const yesCount = pairRows.filter(r => r.verdict === "YES").length;
  const noCount = pairRows.filter(r => r.verdict === "NO").length;
  const heldBound = (threshold: number, share: number) => ({
    threshold_before: threshold,
    threshold_after: threshold,
    share_level: share,
    nights_used: 0,
    usable_pairs_used: 0,
    window_first_date: null,
    curve_intercept: null,
    curve_steepness: null,
    pull_centre: config.thresholds.pull_start_steepness,
    estimate: null,
    gap: null,
    nights_beyond_ignore_range: 0,
    move_limited_by: "none" as const,
    held_because: "not_enough_evidence" as const,
  });
  return SimilarityThresholdRowSchema.parse({
    version,
    date: key.date,
    run_id: key.run_id,
    scorer_model: "fixture-encoder",
    cosine_weight: 1,
    judge_model: "fixture-judge",
    judge_policy_version: version,
    config_versions: canonicalSimilarityJson({ [JUDGE_FILE]: config.version }, false),
    ...prefixBound("lower", heldBound(0.64, config.thresholds.lower_share_level)),
    ...prefixBound("upper", heldBound(0.92, config.thresholds.upper_share_level)),
    runners_expected: 1,
    runners_reported: 1,
    pairs_dealt: returnedCount,
    pairs_valid: returnedCount,
    pairs_agreed: returnedCount,
    pairs_unreadable: 0,
    pairs_refused: 0,
    pairs_abandoned: 0,
    disagreement_rate: returnedCount > 0 ? 0 : null,
    unclear_rate: returnedCount > 0 ? 0 : null,
    sample_status: "measured",
    pairs_drawn: returnedCount,
    pairs_returned: returnedCount,
    evaluated_cutoff: 0.87,
    sample_tp: yesCount,
    sample_fp: noCount,
    sample_fn: 0,
    sample_tn: 0,
    slice_outcomes: canonicalSimilarityJson({
      slices: [{
        bucket: "upper_thin",
        low: jsonFloat(0.78),
        high: jsonFloat(0.9),
        available: returnedCount * 2,
        drawn: returnedCount,
        yes: yesCount,
        no: noCount,
        unclear: 0,
        split: 0,
        refused: 0,
      }],
    }, false),
  });
}

async function fileAttemptToState(
  stateDir: string,
  key: ReplayAttempt,
  pairs: readonly (readonly [number, "YES" | "NO"])[],
  firstIndex: number,
  config: ReviewJudgeKnobs,
  options: { compact?: boolean; version?: string; retired?: "null" | "populated" } = {},
) {
  const version = options.version ?? DRAW_VERSION;
  const pairRows = buildPairRows(key, pairs, firstIndex, config, version);
  const currentHistory = buildHeldThresholdRow(key, pairRows, config, version);
  const retired = {
    above_upper_pairs_available: 0, above_upper_pairs_usable: 0, above_upper_same_story_estimated: null,
    below_lower_pairs_available: 0, below_lower_pairs_usable: 0, below_lower_different_story_estimated: null,
    lower_move: 0, upper_move: 0, lower_pull_spread: config.thresholds.pull_spread, upper_pull_spread: config.thresholds.pull_spread,
    pairs_timed_out: 0, decode_seconds_total: 1, decode_seconds_slowest_runner: 1,
    merge_floor_support: '{"first_date":null,"nights_used":0,"usable_at_or_above":0,"usable_below":0,"width":0.03}',
  };
  const historicalShape = Object.fromEntries(Object.keys(retired).map(name =>
    [name, (name === "merge_floor_support" ? z.string() : z.number()).nullable()]));
  const historyRow = { ...currentHistory, ...(options.retired === undefined ? {}
    : options.retired === "null" ? Object.fromEntries(Object.keys(retired).map(name => [name, null])) : retired) };
  const thresholdContract: LedgerRowContract<Record<string, unknown>> = {
    schemaVersion: version,
    // Freeze historical physical columns; only the real reader should normalize them away.
    schema: options.retired === undefined ? SimilarityThresholdRowSchema
      : SimilarityThresholdRowSchema.out.safeExtend(historicalShape),
  };
  const writer: WriterIdentity = {
    run_id: key.run_id,
    attempt: key.attempt,
    job: "save_council_results",
    pipeline_name: null,
    task_name: null,
    shard: 0,
    producer: "tests.replay-threshold-advice",
    git_sha: "a".repeat(40),
  };
  const ledgerSettings = {
    format: "parquet" as const,
    compression_raw: "snappy" as const,
    compression_compact: "zstd" as const,
  };
  const pairReg = {
    name: "pair-verdicts",
    family: "content-similarity-judge",
    lifecycle_status: "active" as const,
    grain: "raw-and-compact" as const,
    prefix: ["content-similarity-judge", "pair-verdicts"],
  };
  const thresholdReg = {
    name: "threshold-history",
    family: "content-similarity-judge",
    lifecycle_status: "active" as const,
    grain: "raw-and-compact" as const,
    prefix: ["content-similarity-judge", "threshold-history"],
  };

  if (options.compact) {
    const pairUnitId = createUnitId({
      ledger: "pair-verdicts",
      covers: key.date,
      runId: key.run_id,
      job: "save_council_results",
      pipelineName: null,
      taskName: null,
      shard: 0,
      producer: writer.producer,
    });
    const thresholdUnitId = createUnitId({
      ledger: "threshold-history",
      covers: key.date,
      runId: key.run_id,
      job: "save_council_results",
      pipelineName: null,
      taskName: null,
      shard: 0,
      producer: writer.producer,
    });
    const pairOut = await persistCompactLedger({
      ledger: "pair-verdicts",
      rowContract: { schemaVersion: version, schema: SimilarityPairRowSchema },
      period: { tier: "compact", period: "daily", covers: key.date, builtFrom: 1 },
      rows: pairRows.map(row => ({
        identity: {
          ledger: "pair-verdicts" as const,
          covers: key.date,
          run_id: key.run_id,
          attempt: key.attempt,
          job: "save_council_results" as const,
          pipeline_name: null,
          task_name: null,
          shard: 0,
          unit_id: pairUnitId,
        },
        row,
      })),
      writerContext: { ...writer, job: "run-tasks" },
      registryEntry: pairReg,
      ledgerSettings,
      outputRoot: stateDir,
    });
    const histOut = await persistCompactLedger({
      ledger: "threshold-history",
      rowContract: thresholdContract,
      period: { tier: "compact", period: "daily", covers: key.date, builtFrom: 1 },
      rows: [{
        identity: {
          ledger: "threshold-history" as const,
          covers: key.date,
          run_id: key.run_id,
          attempt: key.attempt,
          job: "save_council_results" as const,
          pipeline_name: null,
          task_name: null,
          shard: 0,
          unit_id: thresholdUnitId,
        },
        row: historyRow,
      }],
      writerContext: { ...writer, job: "run-tasks" },
      registryEntry: thresholdReg,
      ledgerSettings,
      outputRoot: stateDir,
    });
    for (const [reg, out, rowCount] of [[pairReg, pairOut, pairRows.length], [thresholdReg, histOut, 1]] as const) {
      if (out.status !== "written" || out.files.length === 0) throw new Error("Failed to write compact fixture");
      const fullPath = join(stateDir, out.files[0]!.path);
      const bytes = await readFile(fullPath);
      const indexDir = join(stateDir, "compact", ...reg.prefix, "index");
      await mkdir(indexDir, { recursive: true });
      for (const emptyPeriod of ["yearly", "monthly"] as const) {
        await writeFile(join(indexDir, `${emptyPeriod}.json`), JSON.stringify({
          version: COMPACT_INDEX_VERSION,
          ledger: reg.name,
          period: emptyPeriod,
          entries: [],
          coverage: [],
        }));
      }
      await writeFile(join(indexDir, "daily.json"), JSON.stringify({
        version: COMPACT_INDEX_VERSION,
        ledger: reg.name,
        period: "daily",
        entries: [{
          covers: key.date,
          rows: rowCount,
          bytes: bytes.byteLength,
          file_sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
        coverage: [],
      }));
    }
    return;
  }

  await persistLedger({
    ledger: "pair-verdicts",
    rowContract: { ...SimilarityPairRowContract, schemaVersion: version },
    period: { tier: "raw", covers: key.date },
    rows: pairRows,
    writerContext: writer,
    registryEntry: pairReg,
    ledgerSettings,
    outputRoot: stateDir,
  });
  await persistLedger({
    ledger: "threshold-history",
    rowContract: thresholdContract,
    period: { tier: "raw", covers: key.date },
    rows: [historyRow],
    writerContext: writer,
    registryEntry: thresholdReg,
    ledgerSettings,
    outputRoot: stateDir,
  });
}

test("exact replay preserves attempt-1 discovery across same-date retries, compacted partitions, and CLI JSON output", async () => {
  const base = join(REPO_ROOT, "backend", "var");
  await mkdir(base, { recursive: true });
  const scratch = await mkdtemp(join(base, "replay-advice-test-"));
  try {
    const stateDir = join(scratch, "state");
    const { judge } = await readSimilarityReviewSettings(DEFAULT_CONFIG_DIR);

    const first = parseReplayAttempt(FIRST, `${LATER}-9`, 1);
    const retry = parseReplayAttempt(FIRST, first.run_id, 2);
    const later = parseReplayAttempt(LATER, "2026-11-29-10", 1);

    // Compact day 1 + two raw attempts on day 1/2 under consistent policy stamp.
    await fileAttemptToState(stateDir, first, UPPER_SCORES, 0, judge, { compact: true, version: "2026-11-30", retired: "populated" });
    await fileAttemptToState(stateDir, retry, [[0.835, "NO"], [0.845, "NO"]], 100, judge, { version: "2026-11-30", retired: "null" });
    await fileAttemptToState(stateDir, later, [[0.835, "YES"], [0.845, "YES"]], 200, judge, { version: "2026-11-30" });

    const saved = await readSavedReviews(stateDir, [first, retry, later]);
    for (const review of saved) {
      expect(review.history).not.toHaveProperty("lower_move");
      expect(review.history).not.toHaveProperty("merge_floor_support");
    }
    const report = replaySavedReviews(saved, { config: judge, legacyUpperReference: 0.85 });
    const [proposed, retried, confirmed] = report.reviews;

    expect(proposed?.returned_pairs).toBe(UPPER_SCORES.length);
    expect(retried?.returned_pairs).toBe(2);
    expect(proposed?.upper.advice.status).toBe("checking");
    expect(proposed?.upper.advice.candidate).toBe(0.83);
    expect(retried?.upper.advice.reason).toBe("retry_not_confirmation");
    expect(retried?.upper.advice.supported_dates).toEqual([FIRST]);
    expect(confirmed?.upper.advice.status).toBe("recommend");
    expect(confirmed?.upper.advice.candidate).toBe(0.83);
    expect(confirmed?.upper.advice.supported_dates).toEqual([FIRST, LATER]);
    expect(report.movement.upper.confirmed_advice.first_action).toEqual(later);
    expect(report.movement.upper.confirmed_advice.utc_days_from_first_review).toBe(1);
    expect(report.movement.upper.recorded_live_moves.first_action).toBeNull();

    // CLI invocation prints valid JSON and rejects out-of-order or missing attempts with exit code 2.
    const stdout: string[] = [];
    const cliCode = await runReplayThresholdAdviceCli([
      "--state-root", stateDir,
      "--config-dir", DEFAULT_CONFIG_DIR,
      "--legacy-upper-reference", "0.85",
      "--review", FIRST, first.run_id, "1",
      "--review", LATER, later.run_id, "1",
    ], { stdout: text => stdout.push(text) });
    expect(cliCode).toBe(0);
    const parsedCli = JSON.parse(stdout.join("")) as AdviceReplay;
    expect(parsedCli.reviews).toHaveLength(2);
    expect(parsedCli.reviews[1]?.upper.advice.status).toBe("recommend");

    const badOrderCode = await runReplayThresholdAdviceCli([
      "--state-root", stateDir,
      "--config-dir", DEFAULT_CONFIG_DIR,
      "--legacy-upper-reference", "0.85",
      "--review", LATER, later.run_id, "1",
      "--review", FIRST, first.run_id, "1",
    ], { stderr: () => {} });
    expect(badOrderCode).toBe(2);

    const missingAttemptCode = await runReplayThresholdAdviceCli([
      "--state-root", stateDir,
      "--config-dir", DEFAULT_CONFIG_DIR,
      "--legacy-upper-reference", "0.85",
      "--review", FIRST, first.run_id, "3",
    ], { stderr: () => {} });
    expect(missingAttemptCode).toBe(2);

    // Current DRAW_VERSION (2026-12-10) raw chat settlements also replay cleanly,
    // and non-consecutive confirmation dates hold with confirmation_not_consecutive.
    const chatStateDir = join(scratch, "chat-state");
    const chatDayOne = parseReplayAttempt("2026-12-10", "2026-12-10-1", 1);
    const chatDayTwo = parseReplayAttempt("2026-12-11", "2026-12-11-1", 1);
    const chatSkipped = parseReplayAttempt("2026-12-13", "2026-12-13-1", 1);
    await fileAttemptToState(chatStateDir, chatDayOne, UPPER_SCORES, 500, judge);
    await fileAttemptToState(chatStateDir, chatDayTwo, [[0.835, "YES"], [0.845, "YES"]], 600, judge);
    await fileAttemptToState(chatStateDir, chatSkipped, [[0.835, "YES"], [0.845, "YES"]], 700, judge);
    const chatReviews = await readSavedReviews(chatStateDir, [chatDayOne, chatDayTwo]);
    const chatReplay = replaySavedReviews(chatReviews, { config: judge, legacyUpperReference: 0.85 });
    expect(chatReplay.reviews[1]?.upper.advice.status).toBe("recommend");

    const skippedReviews = await readSavedReviews(chatStateDir, [chatDayOne, chatSkipped]);
    const skippedReplay = replaySavedReviews(skippedReviews, { config: judge, legacyUpperReference: 0.85 });
    expect(skippedReplay.reviews[1]?.upper.advice.status).toBe("hold");
    expect(skippedReplay.reviews[1]?.upper.advice.reason).toBe("confirmation_not_consecutive");

    // Out-of-write-order raw settlements are refused.
    const outOfWriteOrderDir = join(scratch, "write-order-state");
    await fileAttemptToState(outOfWriteOrderDir, chatDayTwo, [[0.835, "YES"]], 800, judge);
    await Bun.sleep(5);
    await fileAttemptToState(outOfWriteOrderDir, chatDayOne, UPPER_SCORES, 900, judge);
    await expect(readSavedReviews(outOfWriteOrderDir, [chatDayOne, chatDayTwo]))
      .rejects.toThrow("raw settlements are out of UTC write order");
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});
