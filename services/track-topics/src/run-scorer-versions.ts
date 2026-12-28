/** Which join scorer version does tonight's run fit and file, and does a failed audit roll the one in force back? */
import {
  TreeSettingTrialsRowContract, type TopicMetricsRow, type TopicTreeCasesRow, type TopicTreeVerdictsRow,
  type TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { boundShare } from "./bound-share";
import {
  isScorerSetting, listLatestTrials, parseScorer, parseTreeSetting, readScorerInForce, type MissedJoinCeiling,
} from "./decide-tree-trial";
import { SCORER_AUDIT_METRIC, type JoinScorer, type JoinScorerSettings } from "./declare-join-scorer";
import {
  checkJoinScorer, fitJoinScorer, limitCutStep, listJoinExamples, splitJoinExamples,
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
  /** The holdout window at the reference floors, and how far above its missed joins the scorer's may go. */
  missedJoinCeiling: MissedJoinCeiling;
  /** A full topic fit ran tonight. */
  fitRun: boolean;
  fitEveryDays: number;
  date: string;
  bootstrap: BootstrapOptions;
}): { scorer: JoinScorer; passes: boolean; reason: string } | null {
  const { history, settings, date } = input;
  if (!input.fitRun || !isFitDue(history.trials, date, input.fitEveryDays)) return null;
  const examples = listScorerExamples(history, settings, input.holdout);
  const fitted = fitJoinScorer(examples.fit, settings, input.founderFloor);
  if (fitted.scorer === null) {
    writeEventLine({ event: "join_scorer_not_fitted", reason: fitted.reason });
    return null;
  }
  const inForce = readScorerInForce(history.trials);
  const scorer = limitCutStep(fitted.scorer, inForce === null ? null : parseScorer(inForce), settings.max_cut_step);
  return { scorer, ...checkJoinScorer(
    scorer, examples.holdout, settings, input.bootstrap, input.founderFloor, input.missedJoinCeiling) };
}

/**
 * The rows that roll back the scorer in force and restore the one before it, when the second model family, over all
 * the nights that version joined, confirms so few of its joins that its precision is surely below the floor. Fewer than
 * `minSettled` settled joins decide nothing, and nothing is restored when tonight already adopted a scorer, which takes
 * over instead.
 */
export function rollBackScorer(input: Night & {
  trials: readonly TreeSettingTrialsRow[];
  /** Tonight's audit. */
  audit: ScorerAudit | null;
  /** The metrics rows of earlier days, the earlier audits among them. */
  pastRows: readonly TopicMetricsRow[];
  minSettled: number;
  floor: number;
  confidence: number;
  adopted: boolean;
}): TreeSettingTrialsRow[] {
  const { trials, date, runId } = input;
  const inForce = readScorerInForce(trials);
  if (inForce === null) return [];
  const { numerator, denominator } = sumAudits(input.pastRows, input.audit, trials, inForce.trial_id);
  if (denominator < input.minSettled) return [];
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

/** A version's audited joins: tonight's, and each earlier night's whose audit ran while it was in force. */
function sumAudits(
  pastRows: readonly TopicMetricsRow[], tonight: ScorerAudit | null, trials: readonly TreeSettingTrialsRow[],
  trialId: string,
): ScorerAudit {
  // A night's audit runs before its own trials are filed, so it reads the scorer in force the day before.
  const own = pastRows.filter(row => row.metric_id === SCORER_AUDIT_METRIC
    && readScorerInForce(trials.filter(trial => trial.date < row.date))?.trial_id === trialId);
  return [...own, ...tonight === null ? [] : [tonight]].reduce<ScorerAudit>(
    (sum, one) => ({ numerator: sum.numerator + one.numerator, denominator: sum.denominator + one.denominator }),
    { numerator: 0, denominator: 0 });
}
