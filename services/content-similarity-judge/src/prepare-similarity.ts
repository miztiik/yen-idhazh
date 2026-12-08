/** Schedule and prepare similarity work without writing files or running a model. */
import { join, resolve } from "node:path";
import { CouncilCellSchema, type CouncilCell } from "@idhazh/common-contracts";
import { z } from "zod";
import { canonicalSimilarityJson } from "./canonical-similarity-json";
import type { ClusterDraw } from "./declare-cluster-draw";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import { DrawAttemptSchema, UtcDay } from "./declare-similarity-preparation";
import { filedSimilarityDates, followSimilarityHistory, similarityFeedback } from "./follow-similarity-history";
import type { CouncilLedgerRead } from "./declare-similarity-history";
import { recipeScorer } from "./identify-similarity-score";
import { similaritySlots } from "./read-prepared-pairs";
import { readClusterDrawDay, readClusterDrawWindow } from "./read-cluster-draw-corpus";
import { CANARY_FILE, JUDGE_FILE, readSimilarityPreparationSettings } from "./read-similarity-preparation-settings";
import { renderClusterDraw } from "./render-cluster-draw";
import { emptySimilarityCsv } from "./write-similarity-preparation-bytes";

export { openClusterDraw } from "./open-cluster-draw";
export { readClusterDrawPlan, requireClusterPlanningFit } from "./read-cluster-draw-plan";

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
  root: string, configRoot: string, readLedger: CouncilLedgerRead, pairBudget: number,
) {
  const corpusRoot = resolve(root, join("frontend", "public", "digest"));
  const { judge, canaries, readJudgeStamp } = await readSimilarityPreparationSettings(resolve(root, configRoot));
  const versions = canonicalSimilarityJson({ [JUDGE_FILE]: judge.version, [CANARY_FILE]: canaries.version }, false);
  const { draw, thresholds } = judge;

  function checkFit(shards: number, shardSeconds: number) {
    z.int().positive().parse(shards);
    z.number().nonnegative().parse(shardSeconds);
    const drawn = Math.ceil(pairBudget / shards);
    const checks = Math.ceil(canaries.pairs.length / shards);
    const seconds = (drawn + checks) * SECONDS_A_JUDGED_PAIR;
    if (seconds > shardSeconds) throw new Error(
      `Similarity needs ${seconds.toFixed(0)} s against ${shardSeconds.toFixed(0)} s of shard time: `
      + `${pairBudget} draw pairs over ${shards} shards is ${drawn} per shard, plus ${checks} `
      + `of ${canaries.pairs.length} known-answer pairs at ${SECONDS_A_JUDGED_PAIR} s per pair. `
      + "Lower the cluster recipe's pair budget, raise Council shards, reduce the canary count, or raise the available shard time within the 6 h job ceiling.",
    );
  }

  async function schedule(input: ScheduleRequest): Promise<string[]> {
    const { anchor_date, window, max_dates, max_older_dates, shards, shard_seconds } = Schedule.parse(input);
    checkFit(shards, shard_seconds);
    const filed = await filedSimilarityDates(readLedger, window);
    const repair = window.filter(date => date < anchor_date && !filed.has(date)).sort().reverse();
    return [anchor_date, ...repair.slice(0, Math.min(max_dates - 1, max_older_dates))];
  }

  async function prepare(input: { cell: CouncilCell; trial: boolean; signal: AbortSignal; connect: () => Promise<ClusterDraw> }) {
    const { trial, signal } = input;
    const cell = CouncilCellSchema.parse(input.cell);
    if (cell.judge_id !== SIMILARITY_JUDGE_ID || cell.shard >= cell.shards) throw new Error("Similarity preparation needs a similarity cell");
    const key = DrawAttemptSchema.parse({ date: cell.date, run_id: cell.run_id, attempt: cell.attempt });
    const slots = similaritySlots(cell, trial);
    const today = await readClusterDrawDay(corpusRoot, key.date);
    if (today === undefined) return { ready: false, files: [{ path: slots.draw, bytes: emptySimilarityCsv() }] };
    signal.throwIfAborted();
    const cluster = await input.connect();
    const { merge_floor, cosine_weight, window_hours, recipe } = cluster.recipe;
    const scorer_model = recipeScorer(recipe);
    const [window, history] = await Promise.all([
      readClusterDrawWindow(corpusRoot, today, window_hours),
      followSimilarityHistory(readLedger, key.date, draw.thresholds_lookback_days, scorer_model),
    ]);
    const lower = history.latest?.lower ?? thresholds.lower_start;
    const feedback = await similarityFeedback(history, { ...key, merge_floor, lower_threshold: lower }, thresholds, async () => ({
      ...await readJudgeStamp(), scorer_model, cosine_weight,
    }));
    const request = { ...key, ...window, lower_threshold: lower,
      gaps: (feedback?.gaps ?? []).map(([interval, reference]) => ({ interval, reference })) };
    const result = await cluster.draw(request, signal);
    return renderClusterDraw({ request, key, result, cell, trial, cosineWeight: cosine_weight, versions, feedback: feedback?.source });
  }
  return { checkFit, schedule, prepare };
}
