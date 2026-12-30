/** What numbers and rows does the comparison report show, computed from its named files? */
import { isDeepStrictEqual } from "node:util";
import { LINE_REPLAY_ARMS, type LineReplayDay } from "../../cluster-stories/src/declare-line-replay";
import {
  readingOrderFor, type MatrixCase, type MatrixInput, type MatrixResult, type ReadingOrder,
} from "./declare-canary-matrix";
import { isDecided, type CanaryReportSettings, type ReportRun, type Ruling, type Rulings } from "./declare-canary-report";
import {
  compareArms, estimateFoldLines, narrowByRuling, type ArmDifference, type LineFigure, type LinePair,
} from "./estimate-fold-lines";
import { queueRulings } from "./queue-canary-rulings";
import { NOT_READ, readAnswers, type Answer, type Verdict } from "./read-canary-answers";
import { matrixSchedule } from "./read-canary-matrix";
import { resolvePairTruth, type NightlyReading, type TruthSource } from "./resolve-pair-truth";
import { pickJudge, scoreJudges, type JudgePick, type JudgeScore } from "./score-canary-matrix";
import { selectNearLinePairs } from "./select-canary-matrix-cli";

export type Side = MatrixCase["left"];
export type PairView = LinePair & {
  key: string; date: string; cosine: number; rescaled: number; nightly: NightlyReading;
  source: TruthSource; ruling: Ruling | null;
};
export type CaseView = {
  id: string; cohort: MatrixCase["cohort"]; expected: Verdict | null; ruling: Ruling | null;
  /** In the order the judges read them. */
  sides: readonly [Side, Side];
  answers: readonly Answer[]; pair: PairView | null; queue_at: number | null; split: boolean;
};
export type QueueEntry = {
  key: string; pair: PairView;
  /** In the order the judges read them, or would have. */
  sides: readonly [Side, Side];
  answers: readonly Answer[];
  /** The share-wrong range width at today's line, in points, once this pair and those before it are ruled. */
  narrows_to: number;
};
export type ReasonItem = { group: string; model: number; case_id: string; reason: string; refused: boolean };
export type ProgressCell = {
  model: string; slice: number; total: number; done: number; refused: number; failed: number; pending: number;
  proof: string | null; cpu: string | null; run: string | null;
};
export type ReportModel = {
  rendered_at: string; run_ids: string[]; input_sha256: string; git_sha: string;
  definition: { yes: string; no: string };
  models: { key: string; name: string; current: boolean }[];
  cases: CaseView[];
  /** Pairs outside the picked range that fold at some line: the judges never read them. */
  outside: PairView[];
  days: LineReplayDay[];
  line_values: number[]; today: number;
  picked: { eligible: number; picked: number; min_score: number; max_score: number };
  queue: QueueEntry[];
  rulings: Record<string, Ruling>; unmatched_rulings: number;
  judges: JudgeScore[]; pick: JudgePick;
  lines: LineFigure[]; arm_changes: ArmDifference[];
  reasons: { groups: string[]; items: ReasonItem[] };
  progress: ProgressCell[];
  coverage: { readings_done: number; readings_total: number; queued: number; ruled: number; skipped: number };
};
export type ReportFiles = {
  input: MatrixInput; input_sha256: string; results: readonly MatrixResult[]; days: readonly LineReplayDay[];
  rulings: Rulings | null; settings: CanaryReportSettings; today: number;
  /** Cases with any title and time the input lacks filled from the published digests. */
  cases: readonly MatrixCase[];
  /** Published left and right sides of the unread pairs a person may rule. */
  outsideSides: ReadonlyMap<string, readonly [Side, Side]>;
};
type ReplayPair = LineReplayDay["pairs"][number] & { date: string };

/** The judged pairs the pick could reach, each once from its earliest day, and the rest. */
function splitReplayPairs(days: readonly LineReplayDay[], minScore: number, maxScore: number) {
  const eligible = new Map<string, ReplayPair>();
  const other = new Map<string, ReplayPair>();
  for (const day of [...days].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const pair of day.trusted ? day.pairs : []) {
      const held = pair.rescaled_score >= minScore && pair.rescaled_score <= maxScore ? eligible : other;
      if (!held.has(pair.pair_key)) held.set(pair.pair_key, { ...pair, date: day.date });
    }
  }
  return { eligible, outside: [...other.values()].filter(pair => !eligible.has(pair.pair_key)) };
}

/** Pairs no judge could read that fold under today's rules at some value: their published text is needed. */
export const unreadRuleFolds = (days: readonly LineReplayDay[], range: MatrixInput["settings"]["near_line"]) =>
  splitReplayPairs(days, range.min_score, range.max_score).outside
    .filter(pair => pair.together.rules.some(Boolean));

const inReadingOrder = (order: ReadingOrder, [left, right]: readonly [Side, Side]) =>
  order === "as_filed" ? [left, right] as const : [right, left] as const;

function readDefinition(prompt: string) {
  // Each verdict's meaning is one prompt line, with or without a list marker.
  const lines = prompt.split("\n").map(one => one.replace(/^- /u, ""));
  const line = (verdict: Verdict) => {
    const found = lines.find(one => one.startsWith(`${verdict}: `));
    if (!found) throw new Error(`The judge prompt has no ${verdict} line to state the definition`);
    return found.slice(verdict.length + 2);
  };
  return { yes: line("YES"), no: line("NO") };
}

/** Keyword rules; the first group with a whole word or phrase in the reason wins. */
export function groupReason(reason: string, groups: CanaryReportSettings["reason_groups"]): string {
  const text = reason.toLowerCase();
  return groups.find(group => group.words.some(word => new RegExp(`(?<![a-z0-9])${word}(?![a-z0-9])`, "u").test(text)))
    ?.name ?? "other";
}

/** One cell per model and slice, from whatever result files exist. */
function countProgress(input: MatrixInput, results: readonly MatrixResult[], answers: ReadonlyMap<string, Answer[]>): ProgressCell[] {
  return input.settings.models.flatMap((model, at) => Array.from({ length: input.slices }, (_, slice) => {
    const result = results.find(one => one.model === model.key && one.slice === slice);
    const scheduled = matrixSchedule(input, slice);
    const states = scheduled.map(one => answers.get(one.id)![at]!.state);
    const count = (...wanted: Answer["state"][]) => states.filter(state => wanted.includes(state)).length;
    return {
      model: model.key, slice, total: scheduled.length, done: count("accepted"), refused: count("refused"),
      failed: count("timeout", "transport_error"), pending: count("pending"),
      proof: result?.proof ?? null, cpu: result?.host.cpu_model ?? null,
      run: result ? `${result.run_id} attempt ${result.attempt}` : null,
    };
  }));
}

export function summarizeCanaryReport(files: ReportFiles, renderedAt: Date): ReportModel {
  const { input, results, days, settings, today } = files;
  const { min_score, max_score } = input.settings.near_line;
  const models = input.settings.models.map(({ key, name, models_file }) =>
    ({ key, name, current: models_file === input.judge.models_file }));
  const lineValues = days[0]!.line_values;
  if (days.some(day => !isDeepStrictEqual(day.line_values, lineValues))) {
    throw new Error("The replay days were run at different line values");
  }

  // The weights depend on how many pairs the pick chose from, so the days must give exactly the input's pick.
  const selected = selectNearLinePairs(days, input.settings.near_line);
  const nearLine = input.cases.filter(one => one.cohort === "near_line").map(one => one.pair!);
  const byKey = new Map(selected.pairs.map(pair => [pair.pair_key, pair]));
  if (nearLine.length !== selected.pairs.length || !nearLine.every(pair => isDeepStrictEqual(byKey.get(pair.pair_key), pair))) {
    throw new Error("The replay days differ from the ones the comparison's near-line pairs were picked from");
  }
  const { eligible, outside } = splitReplayPairs(days, min_score, max_score);
  const rulings = new Map(files.rulings?.rulings.map(one => [one.pair_key, one.ruling]));
  const view = (pair: ReplayPair, standsFor: number, verdicts: readonly (Verdict | null)[]): PairView => {
    const chance = pair.judged.sampling_chance;
    if (chance <= 0) throw new Error(`Judged pair ${pair.pair_key} has no chance of being judged`);
    const ruling = rulings.get(pair.pair_key) ?? null;
    return {
      key: pair.pair_key, date: pair.date, cosine: pair.cosine, rescaled: pair.rescaled_score, nightly: pair.judged,
      together: pair.together, weight: standsFor / chance, ruling, ...resolvePairTruth(ruling, verdicts, pair.judged),
    };
  };

  const answers = readAnswers(input, results);
  const cases: CaseView[] = files.cases.map(one => {
    const own = answers.get(one.id)!;
    const verdicts = own.map(answer => answer.verdict);
    return {
      id: one.id, cohort: one.cohort, expected: one.expected, ruling: rulings.get(one.id) ?? null,
      sides: inReadingOrder(one.reading_order, [one.left, one.right]), answers: own,
      pair: one.pair ? view(eligible.get(one.id)!, selected.eligible / nearLine.length, verdicts) : null,
      queue_at: null, split: new Set(verdicts.filter(verdict => verdict !== null)).size > 1,
    };
  });
  const outsideFolds = outside.filter(pair => LINE_REPLAY_ARMS.some(arm => pair.together[arm].some(Boolean)))
    .map(pair => view(pair, 1, []));

  const todayAt = lineValues.indexOf(today);
  if (todayAt < 0) throw new Error(`Today's line ${today} is not one of the replayed line values`);
  const pairs = [...cases.flatMap(one => one.pair ?? []), ...outsideFolds];
  const byPair = new Map(pairs.map(pair => [pair.key, pair]));
  const byCase = new Map(cases.map(one => [one.id, one]));
  const order = queueRulings(pairs.map(pair => ({
    key: pair.key, weight: pair.weight, folds: pair.together.rules.some(Boolean),
    all_same: byCase.get(pair.key)?.answers.every(answer => answer.verdict === "YES") ?? false,
  })), settings.queue_limit);
  const narrowsTo = narrowByRuling(pairs, todayAt, order);
  const queue = order.map((key, at): QueueEntry => {
    const one = byCase.get(key);
    const published = files.outsideSides.get(key);
    if (!one && !published) throw new Error(`No published text for queued pair ${key}`);
    return {
      key, pair: byPair.get(key)!, narrows_to: narrowsTo[at]!,
      sides: one?.sides ?? inReadingOrder(readingOrderFor(key), published!),
      answers: one?.answers ?? models.map(() => NOT_READ),
    };
  });
  const queuedAt = new Map(order.map((key, at) => [key, at]));
  for (const one of cases) one.queue_at = queuedAt.get(one.id) ?? null;

  const judges = scoreJudges(models, cases, input.settings.instruction_check);
  const groups = [...settings.reason_groups.map(group => group.name), "other"];
  const reasons = cases.flatMap(one => one.answers.flatMap((answer, model) =>
    answer.verdict === "NO" && answer.reason ? [{
      group: groupReason(answer.reason, settings.reason_groups), model, case_id: one.id, reason: answer.reason,
      refused: answer.state === "refused",
    }] : []));

  const progress = countProgress(input, results, answers);
  const ruled = queue.filter(entry => isDecided(rulings.get(entry.key))).length;
  const lineKeys = new Set(pairs.map(pair => pair.key));
  const trusted = days.filter(day => day.trusted);
  return {
    rendered_at: renderedAt.toISOString(),
    run_ids: [...new Set(results.map(result => result.run_id))].sort((a, b) => Number(a) - Number(b)),
    input_sha256: files.input_sha256, git_sha: input.git_sha,
    definition: readDefinition(input.prompt.system),
    models, cases, outside: outsideFolds, days: [...days], line_values: lineValues, today,
    picked: { eligible: selected.eligible, picked: nearLine.length, min_score, max_score },
    queue,
    rulings: Object.fromEntries(rulings), unmatched_rulings: [...rulings.keys()].filter(key => !lineKeys.has(key)).length,
    judges, pick: pickJudge(judges, settings.pick_margin),
    lines: estimateFoldLines({ pairs, days: trusted, lineValues, today }),
    arm_changes: compareArms(pairs, lineValues),
    reasons: { groups, items: reasons },
    progress,
    coverage: {
      readings_done: progress.reduce((sum, cell) => sum + cell.total - cell.pending, 0),
      readings_total: progress.reduce((sum, cell) => sum + cell.total, 0),
      queued: queue.length, ruled,
      skipped: queue.filter(entry => rulings.get(entry.key) === "skip").length,
    },
  };
}

/** Unruled queue pairs or missing readings can still change the numbers. */
export const isProvisional = ({ coverage }: ReportModel) =>
  coverage.ruled + coverage.skipped < coverage.queued || coverage.readings_done < coverage.readings_total;

export function summarizeRun(model: ReportModel, reportFile: string): ReportRun {
  const { readings_done, readings_total, ruled, queued } = model.coverage;
  return {
    rendered_at: model.rendered_at, report_file: reportFile, run_ids: model.run_ids,
    readings_done, readings_total, ruled, queued, pick: model.pick.model, provisional: isProvisional(model),
    judges: model.judges.map(judge => ({
      key: judge.key, known_right: judge.known.right, ruled_right: judge.ruled.right, ruled_read: judge.ruled.read,
    })),
  };
}
