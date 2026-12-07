/** Schedule and prepare similarity work without writing files or running a model. */
import { join, resolve } from "node:path";
import { CouncilCellSchema, type CouncilCell } from "@idhazh/common-contracts";
import { z } from "zod";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import { cutSimilarityGrid } from "./cut-similarity-grid";
import { dealSimilarityDraw } from "./deal-similarity-draw";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import { DrawAttemptSchema, DrawSamplingSchema, SAMPLING_VERSION, UtcDay } from "./declare-similarity-preparation";
import { filedSimilarityDates, followSimilarityHistory, similarityFeedback } from "./follow-similarity-history";
import type { CouncilLedgerRead } from "./declare-similarity-history";
import { similaritySlots } from "./read-prepared-pairs";
import { readSimilarityDay, utcDaysBefore } from "./read-similarity-corpus";
import { CANARY_FILE, JUDGE_FILE, readSimilarityPreparationSettings } from "./read-similarity-preparation-settings";
import { SCORER_MODEL, scoreSimilarityPool } from "./score-similarity-pool";
import { requireSimilarityUnicode } from "./similarity-unicode";
import { emptySimilarityCsv, similarityCsv, similarityPoolBytes, similaritySamplingBytes } from "./write-similarity-preparation-bytes";

export type { CouncilLedgerRead } from "./declare-similarity-history";
const Schedule = z.object({
  anchor_date: UtcDay, window: z.array(UtcDay),
  max_dates: z.int().positive(), max_older_dates: z.int().nonnegative(),
  shards: z.int().positive(), shard_seconds: z.number().nonnegative(),
}).refine(({ anchor_date, window }) => new Set(window).size === window.length
  && window.includes(anchor_date) && window.every(date => date <= anchor_date), "Similarity schedule needs a unique window ending at the anchor");
type ScheduleRequest = Omit<z.input<typeof Schedule>, "window"> & { window: readonly string[] };

// Worst measured time for judging one pair in both orders, not cost per model request.
const SECONDS_A_JUDGED_PAIR = 110.98;

export async function loadSimilarityPreparation(
  root: string, configRoot: string, readLedger: CouncilLedgerRead, digestRoot?: string,
) {
  const corpusRoot = resolve(root, digestRoot ?? join("frontend", "public", "digest"));
  const { judge, canaries, assemble, readJudgeStamp } = await readSimilarityPreparationSettings(resolve(root, configRoot));
  const versions = canonicalSimilarityJson({ [JUDGE_FILE]: judge.version, [CANARY_FILE]: canaries.version }, false);
  const { draw, thresholds, diagnostics } = judge;
  const cosineWeight = assemble.same_story.cosine_weight;

  function checkFit(shards: number, shardSeconds: number) {
    z.int().positive().parse(shards);
    z.number().nonnegative().parse(shardSeconds);
    const drawn = Math.ceil(draw.pair_budget / shards);
    const checks = Math.ceil(canaries.pairs.length / shards);
    const seconds = (drawn + checks) * SECONDS_A_JUDGED_PAIR;
    if (seconds > shardSeconds) throw new Error(
      `Similarity needs ${seconds.toFixed(0)} s against ${shardSeconds.toFixed(0)} s of shard time: `
      + `${draw.pair_budget} draw pairs over ${shards} shards is ${drawn} per shard, plus ${checks} `
      + `of ${canaries.pairs.length} known-answer pairs at ${SECONDS_A_JUDGED_PAIR} s per pair. `
      + "Lower draw.pair_budget, raise Council shards, reduce the canary count, or raise the available shard time within the 6 h job ceiling.",
    );
  }

  async function schedule(input: ScheduleRequest): Promise<string[]> {
    const { anchor_date, window, max_dates, max_older_dates, shards, shard_seconds } = Schedule.parse(input);
    checkFit(shards, shard_seconds);
    const filed = await filedSimilarityDates(readLedger, window);
    const repair = window.filter(date => date < anchor_date && !filed.has(date)).sort().reverse();
    return [anchor_date, ...repair.slice(0, Math.min(max_dates - 1, max_older_dates))];
  }

  async function prepare(input: { cell: CouncilCell; trial: boolean }) {
    const { trial } = input;
    const cell = CouncilCellSchema.parse(input.cell);
    if (cell.judge_id !== SIMILARITY_JUDGE_ID || cell.shard >= cell.shards) throw new Error("Similarity preparation needs a similarity cell");
    const key = DrawAttemptSchema.parse({ date: cell.date, run_id: cell.run_id, attempt: cell.attempt });
    const slots = similaritySlots(cell, trial);
    const today = await readSimilarityDay(corpusRoot, key.date);
    if (today === undefined) return { ready: false, files: [{ path: slots.draw, bytes: emptySimilarityCsv() }] };
    requireSimilarityUnicode();

    const [earlier, history] = await Promise.all([
      Promise.all(utcDaysBefore(key.date, Math.ceil(assemble.same_story_window_hours / 24))
        .map(date => readSimilarityDay(corpusRoot, date))).then(days => days.filter(day => day !== undefined)),
      followSimilarityHistory(readLedger, key.date, draw.thresholds_lookback_days),
    ]);
    const lower = history.latest?.lower ?? thresholds.lower_start;
    const floor = assemble.same_story.floor_min;
    const grid = cutSimilarityGrid(lower, floor, draw);
    const sampling = DrawSamplingSchema.parse({
      ...key, version: SAMPLING_VERSION, merge_floor: floor, lower_threshold: Math.max(lower, grid.lowerAnchor),
      lower_anchor: grid.lowerAnchor, half_width: draw.thin_band_half_width, pair_budget: draw.pair_budget, slices: grid.slices,
    });
    const pool = scoreSimilarityPool(today, earlier, assemble);
    const feedback = await similarityFeedback(history, sampling, thresholds, async () => ({
      ...await readJudgeStamp(), scorer_model: SCORER_MODEL, cosine_weight: cosineWeight,
    }));
    const { drawn, applied } = dealSimilarityDraw(pool, grid, draw, {
      date: key.date, shards: cell.shards, cosineWeight, gaps: feedback?.gaps ?? [],
    });
    const ready = drawn.length > 0;
    const files = [
      { path: slots.draw, bytes: similarityCsv(drawn, sampling, cosineWeight, versions) },
      { path: slots.pool, bytes: similarityPoolBytes(key, pool, diagnostics.score_bins, assemble) },
    ];
    if (ready) {
      const declaration = applied ? DrawSamplingSchema.parse({ ...sampling, feedback_source: feedback!.source }) : sampling;
      files.push({ path: slots.sampling, bytes: similaritySamplingBytes(declaration) });
    }
    return { ready, files };
  }
  return { checkFit, schedule, prepare };
}
