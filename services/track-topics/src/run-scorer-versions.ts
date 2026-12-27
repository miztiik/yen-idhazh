/** Which join scorer version does tonight's run fit and file, and does a failed audit roll the one in force back? */
import {
  TreeSettingTrialsRowContract, type TopicTreeCasesRow, type TopicTreeVerdictsRow, type TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { boundShare } from "./bound-share";
import {
  isScorerSetting, listLatestTrials, parseScorer, parseTreeSetting, readScorerInForce,
} from "./decide-tree-trial";
import type { JoinScorer, JoinScorerSettings } from "./declare-join-scorer";
import {
  checkJoinScorer, fitJoinScorer, limitCutStep, listCheckableFeatures, listJoinExamples, splitJoinExamples,
} from "./fit-join-scorer";
import { listAnsweredCases, utcDayBefore } from "./read-judged-cases";
import type { BootstrapOptions } from "./score-reference-groups";

/** The second model family's answers on the scorer's live joins: how many it confirmed, of those it settled. */
export type ScorerAudit = { numerator: number; denominator: number };

export type ScorerHistory = {
  cases: readonly TopicTreeCasesRow[];
  answers: ReadonlyMap<string, TopicTreeVerdictsRow>;
  trials: readonly TreeSettingTrialsRow[];
};

type Night = { date: string; runId: string };

export function listScorerExamples(history: ScorerHistory, settings: JoinScorerSettings, holdout: { from: string; to: string }) {
  const answered = (["live", "tune", "holdout"] as const)
    .flatMap(window => listAnsweredCases(history.cases, history.answers, window));
  return splitJoinExamples(listJoinExamples(answered, settings.features), holdout);
}

/** A version is fitted once a week; a carried or restored row is not a new fit. */
function isFitDue(trials: readonly TreeSettingTrialsRow[], date: string, everyDays: number): boolean {
  const firstFiled = new Map<string, string>();
  for (const row of trials) {
    if (!isScorerSetting(parseTreeSetting(row.setting))) continue;
    const held = firstFiled.get(row.trial_id);
    if (held === undefined || row.date < held) firstFiled.set(row.trial_id, row.date);
  }
  return [...firstFiled.values()].every(filed => filed <= utcDayBefore(date, everyDays));
}

/**
 * On the weekly fit run, the scorer the judged joins fit, its cut moved at most one step from the version in force,
 * with whether it clears its held-out gates; null when no fit is due or the joins cannot give one.
 */
export function fitScorerVersion(input: {
  history: ScorerHistory;
  settings: JoinScorerSettings;
  holdout: { from: string; to: string };
  /** The founder floor every join, the scorer's too, must clear. */
  founderFloor: number;
  /** A full topic fit ran tonight. */
  fitRun: boolean;
  fitEveryDays: number;
  date: string;
  bootstrap: BootstrapOptions;
}): { scorer: JoinScorer; passes: boolean; reason: string } | null {
  const { history, settings, date } = input;
  if (!input.fitRun || !isFitDue(history.trials, date, input.fitEveryDays)) return null;
  const examples = listScorerExamples(history, settings, input.holdout);
  const features = listCheckableFeatures(settings.features, examples.holdout);
  if (features.length === 0) {
    writeEventLine({ event: "join_scorer_not_fitted", reason: "no held-out judged joins to check a scorer on" });
    return null;
  }
  const fitted = fitJoinScorer(examples.fit, { ...settings, features }, input.founderFloor);
  if (fitted.scorer === null) {
    writeEventLine({ event: "join_scorer_not_fitted", reason: fitted.reason });
    return null;
  }
  const inForce = readScorerInForce(history.trials);
  const scorer = limitCutStep(fitted.scorer, inForce === null ? null : parseScorer(inForce), settings.max_cut_step);
  return { scorer, ...checkJoinScorer(scorer, examples.holdout, settings, input.bootstrap, input.founderFloor) };
}

/**
 * The rows that roll back the scorer in force and restore the one before it, when the second model family confirms
 * so few of its joins that its precision is surely below the floor.
 */
/**
 * The rows that roll back the scorer in force and restore the one before it, when the second model family confirms
 * so few of its joins that its precision is surely below the floor. Nothing is restored when tonight already adopted
 * a scorer, which takes over instead.
 */
export function rollBackScorer(input: Night & {
  trials: readonly TreeSettingTrialsRow[];
  audit: ScorerAudit | null;
  floor: number;
  confidence: number;
  adopted: boolean;
}): TreeSettingTrialsRow[] {
  const { trials, audit, date, runId } = input;
  const inForce = readScorerInForce(trials);
  if (inForce === null || audit === null) return [];
  const { numerator, denominator } = audit;
  const bounds = boundShare(
    Array.from({ length: denominator }, (_, index) => ({ weight: 1, hit: index < numerator })), input.confidence);
  if (bounds === null || bounds.high >= input.floor) return [];
  const refiled = (row: TreeSettingTrialsRow, status: TreeSettingTrialsRow["status"], reason: string) =>
    TreeSettingTrialsRowContract.schema.parse({
      ...row, version: undefined, date, run_id: runId, gain: null, gain_low: null, gain_high: null, status, reason,
    });
  const rolled = refiled(inForce, "rolled_back",
    `the audit confirmed ${numerator} of ${denominator} of its joins, surely below ${input.floor} precision`);
  const earlier = input.adopted
    ? null : readScorerInForce(listLatestTrials(trials).filter(row => row.trial_id !== inForce.trial_id));
  return earlier === null ? [rolled] : [rolled, refiled(earlier, "active", "restored after a failed audit")];
}
