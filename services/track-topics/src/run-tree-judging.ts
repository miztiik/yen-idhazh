/** What does one topic run score, draw and try on the topic tree from the judge's answers? */
import { createHash } from "node:crypto";
import type {
  HotStories, PlantedTreeCase, TopicMetricsRow, TopicTreeCasesRow, TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { TreeSettingTrialsRowContract } from "@idhazh/common-contracts";
import type { MetricLevel, TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createUuidV5 } from "@idhazh/ledger-file-writer";
import { buildMetricRows } from "./build-metric-rows";
import {
  applyReferenceFloors, applyTreeSetting, decideEventTrial, encodeTreeSetting, isScorerSetting, listEventCandidates,
  listLatestTrials, parseTreeSetting, readScorerInForce, readSettingInForce, type AdoptionLimits,
  type AppliedSettings, type TreeSetting,
} from "./decide-tree-trial";
import type { CaseTree } from "./declare-case-tree";
import type { JoinScorerSettings } from "./declare-join-scorer";
import type { JudgedSettings } from "./declare-quality-settings";
import type { Story, TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeDecision, TreeRelation, TreeRevision } from "./declare-tree-stage-contracts";
import type { EventFacts } from "./declare-view-facts";
import { digestTreeSetting } from "./digest-tree-setting";
import { drawTreeCases, listPlantedRows, treeCaseId } from "./draw-tree-cases";
import { checkJoinScorer } from "./fit-join-scorer";
import { freezeReplaySet, labelsOfTree } from "./freeze-replay-set";
import type { KeptStoryFacts } from "./keep-story-facts";
import { listFactStrata } from "./list-fact-cases";
import { listNameStrata } from "./list-name-cases";
import { listPillStrata } from "./list-pill-cases";
import { listRevisionStrata } from "./judge-tree-revisions";
import {
  holdsMeasures, listBlockStrata, listJoinStrata, listMemberStrata, listPairStrata, listRelationStrata,
  listTopicStrata, replayedJoinCase, type CaseCandidate,
} from "./list-tree-candidates";
import { frozenQuotas, liveQuotas } from "./plan-tree-draw";
import {
  labelsOfRow, listAnsweredCases, listContradictions, resolveVerdicts, utcDayBefore,
  type AnsweredCase, type readTreeHistory,
} from "./read-judged-cases";
import { listWeakestLinks, replayTreeSetting, type Encode } from "./replay-tree-setting";
import { fitScorerVersion, listScorerExamples, rollBackScorer, type ScorerAudit } from "./run-scorer-versions";
import { runTopicTrials, type FrozenWindow } from "./run-topic-trials";
import {
  compareTallies, measureMean, measureWithIntervals, tallyCase, type TreeLabels,
} from "./score-reference-groups";
import { viewRunTree } from "./view-run-tree";

// A namespace constant: a trial keeps one id from the night it is filed to the night it is decided.
const TRIAL_NAMESPACE = "c1f2a7d4-3b8e-4e59-9a6c-0d5b8f2e7a31";

export type TreeJudging = { metrics: TopicMetricsRow[]; cases: TopicTreeCasesRow[]; trials: TreeSettingTrialsRow[] };

export type TreeJudgingInput = {
  map: TopicMap;
  /** How this run's new story clusters joined events, empty when the run linked none. */
  decisions: readonly TreeDecision[];
  /** Story cluster pairs this run linked for the first time. */
  relations: readonly TreeRelation[];
  /** This run's merges and splits, which the judge is asked about. */
  revisions?: readonly TreeRevision[];
  settings: TrackTopicsSettings;
  judged: JudgedSettings;
  scorerSettings: JoinScorerSettings;
  /** The second model family's answers on the scorer's joins tonight; null when it did not audit them. */
  audit: ScorerAudit | null;
  /** The metrics rows of earlier days, which hold earlier nights' audits. */
  pastRows: readonly TopicMetricsRow[];
  registry: TopicMetricsRegistry;
  planted: readonly PlantedTreeCase[];
  history: Awaited<ReturnType<typeof readTreeHistory>>;
  /** What each multi-report event's reports state, which the judge checks beside its why and how. */
  eventFacts?: readonly EventFacts[];
  /** The facts the run kept of the frozen windows' stories, whose names their replay joins by. */
  frozenFacts?: readonly KeptStoryFacts[];
  /** The committed hot list, whose pilled stories the judge checks; null when there is none. */
  hotList: HotStories | null;
  date: string;
  runId: string;
  encode: Encode;
  readStories: (days: { from: string; to: string }) => Promise<Story[]>;
  signal: AbortSignal;
};

export async function runTreeJudging(input: TreeJudgingInput): Promise<TreeJudging> {
  const { map, judged, registry, history, date, runId, encode } = input;
  const levels: MetricLevel[] = ["event", "topic"];
  const inForce = levels.map(level => [level, readSettingInForce(history.trials, level)] as const);
  const scorerRow = input.settings.tree.scorer_enforced ? readScorerInForce(history.trials) : null;
  const settings = applyTreeSetting(
    inForce.reduce((held, [, setting]) => applyTreeSetting(held, setting), input.settings),
    scorerRow === null ? null : parseTreeSetting(scorerRow.setting));
  const prefixes = { topic: settings.encoder.topic_prefix, event: settings.encoder.event_prefix };
  const digestOf = (held: AppliedSettings) => digestTreeSetting(map.recipe, held);
  const bootstrap = { ...judged.bootstrap, seed: date };
  const answers = resolveVerdicts(history.cases, history.verdicts);
  const exclude = new Set([
    ...answers.keys(),
    ...history.cases.filter(row => row.date > utcDayBefore(date, judged.redraw_after_days)).map(row => row.case_id),
  ]);
  // A join asked without the linker's measures teaches no scorer, so a draw holding them may ask it again.
  const unmeasured = new Set(history.cases.filter(row => row.task === "event_join").map(row => row.case_id));
  for (const row of history.cases) if (holdsMeasures(row.features)) unmeasured.delete(row.case_id);
  const result: TreeJudging = { metrics: [], cases: [], trials: [] };

  const scored = (
    answered: readonly Pick<AnsweredCase, "judged" | "verdict">[],
    labels: (held: Pick<AnsweredCase, "judged" | "verdict">) => TreeLabels,
    population: "live" | "tune" | "holdout", settingDigest: string,
  ) => {
    // One set of rows per judge model, so answers from two judges are never averaged together.
    for (const model of new Set(answered.map(held => held.verdict.judge_model))) {
      const own = answered.filter(held => held.verdict.judge_model === model);
      const prompts = [...new Set(own.map(held => held.verdict.prompt_digest))].sort();
      const fingerprint = createHash("sha256")
        .update(canonicalSimilarityJson({ judge_model: model, prompts }, false)).digest("hex").slice(0, 16);
      result.metrics.push(...buildMetricRows({
        registry, date, runId, population, settingDigest, judgeFingerprint: `${model} ${fingerprint}`,
        values: measureWithIntervals(own.map(held => tallyCase(held.judged, labels(held))), bootstrap),
      }));
    }
  };

  // Live: the answers of the council night that has surely finished, scored against the tree each was drawn from.
  const readDays = async (days: readonly string[]) =>
    (await Promise.all(days.map(day => input.readStories({ from: day, to: day })))).flat();
  const lagDay = utcDayBefore(date, judged.verdict_lag_days);
  const live = listAnsweredCases(history.cases, answers, "live");
  const rows = new Map(live.map(held => [held.judged.case_id, held.row]));
  scored(live.filter(held => held.verdict.date === lagDay),
    held => labelsOfRow(rows.get(held.judged.case_id)!), "live", digestOf(settings));

  const tree = await viewRunTree({
    map, decisions: input.decisions, relations: input.relations, encode, eventPrefix: prefixes.event, readDays,
  });
  const floor = settings.events.anchored_similarity;
  const related = floor - judged.rejection_margin;
  const contradictions = listContradictions(live);
  result.cases.push(...drawTreeCases({
    strata: [
      ...listJoinStrata(tree, floor, judged), ...listMemberStrata(tree), ...listPairStrata(tree, related, judged),
      ...listBlockStrata(tree, related, judged, contradictions), ...listTopicStrata(map, tree, date),
      ...listNameStrata(map, date, settings.labels.audit_share), ...listPillStrata(input.hotList, map),
      ...listFactStrata(input.eventFacts ?? [], map, date),
      ...await listRevisionStrata(input.revisions ?? [], readDays),
      ...listRelationStrata(tree, input.relations.map(({ kind, weight, ends }) =>
        ({ kind, weight, source_id: ends[0]!.cluster_id, target_id: ends[1]!.cluster_id }))),
    ],
    quotas: liveQuotas(registry, judged, contradictions.length), window: "live", date, runId, exclude, unmeasured,
  }));

  const frozen: FrozenWindow[] = [];
  // Missed joins are capped from these floors, which no trial moves.
  const referenceSettings = applyReferenceFloors(input.settings, judged.missed_join_ceiling.reference_floors);
  const reference = new Map<"tune" | "holdout", TreeLabels>();
  for (const window of ["tune", "holdout"] as const) {
    // A window still being published is not yet fixed.
    if (judged[window].to >= date) continue;
    const set = await freezeReplaySet({
      window, days: judged[window], readStories: input.readStories, encode, prefixes, cases: history.cases, answers,
      facts: input.frozenFacts ?? [],
    });
    if (set.groups.length === 0) continue;
    const replayed = await replayTreeSetting(set, settings);
    frozen.push({ set, tree: replayed });
    reference.set(window, labelsOfTree(await replayTreeSetting(set, referenceSettings)));
    result.cases.push(...drawTreeCases({
      strata: [...listJoinStrata(replayed, floor, judged), ...listBlockStrata(replayed, related, judged)],
      quotas: frozenQuotas(registry, judged, judged.frozen_nightly[`${window}_joins`], judged.frozen_nightly[`${window}_blocks`]),
      window, date, runId, exclude, unmeasured,
    }));
    const labels = labelsOfTree(replayed);
    // Topic questions on a frozen window belong to a topic trial, which scores each side on its own.
    scored(set.answered.filter(held => !isTopicQuestion(held.judged.task)), () => labels, window, digestOf(settings));
  }
  if (frozen.length === 2) {
    const asked = await runEventTrials();
    const topics = await runTopicTrials({
      trials: history.trials, frozen, settings, judged, registry, answers, exclude, date, runId, bootstrap, digestOf,
      budget: Math.max(0, judged.trial_new_cases - asked), signal: input.signal, score: scored,
    });
    result.cases.push(...topics.cases);
    result.trials.push(...topics.trials);
  }
  result.trials.push(...rollBackScorer({
    trials: history.trials, audit: input.audit, pastRows: input.pastRows,
    minSettled: input.scorerSettings.min_audit_joins, floor: input.scorerSettings.precision_floor,
    confidence: judged.bootstrap.confidence, date, runId,
    adopted: result.trials.some(row => row.status === "active" && holdsScorer(row)),
  }));
  for (const [level, setting] of inForce) if (setting !== null) carrySetting(level, setting);
  if (scorerRow !== null) carryScorer(scorerRow);
  // The ledger keeps the first row of a question in a run, so a measured draw drops the measureless one.
  const measured = new Set(result.cases.filter(row => holdsMeasures(row.features)).map(row => row.case_id));
  result.cases = result.cases.filter(row => holdsMeasures(row.features) || !measured.has(row.case_id));
  if (result.cases.length > 0) result.cases.push(...listPlantedRows(input.planted, date, runId));
  return result;

  /**
   * File the scorer fitted tonight, ahead of any floor step; else decide the waiting trial once its cases are
   * answered, or file the next floor step and ask its new cases.
   */
  async function runEventTrials(): Promise<number> {
    const latest = listLatestTrials(history.trials).filter(row => row.level === "event");
    const expired = utcDayBefore(date, judged.trial_expiry_days);
    const waiting = latest.find(row => row.status === "tried");
    const limits = { reference: reference.get("holdout")!, maxMissedRise: judged.missed_join_ceiling.max_rise,
      minDifferentCases: judged.min_different_event_cases };
    const version = fitScorerVersion({
      history: { cases: history.cases, answers, trials: history.trials }, settings: input.scorerSettings,
      holdout: judged.holdout, founderFloor: settings.tree.founder_floor, limits,
      fitRun: map.fit_reason !== null, fitEveryDays: settings.cadence.fit_every_days, date, bootstrap,
    });
    if (version !== null) {
      const candidate = { join_scorer: version.scorer };
      if (version.passes && settings.tree.scorer_enforced) {
        if (waiting !== undefined) {
          result.trials.push(refileTrial(waiting, "held", "superseded by a newly fitted join scorer"));
        }
        return fileTrial(candidate, `${version.reason}; `);
      }
      const why = settings.tree.scorer_enforced ? version.reason : `the join scorer is switched off; ${version.reason}`;
      result.trials.push(fileRow(candidate, "held", why));
    }
    if (waiting !== undefined) {
      await decideTrial(waiting, waiting.date <= expired, limits);
      return 0;
    }
    const recent = new Set(latest.filter(row => row.date > expired).map(row => row.setting_digest));
    const next = listEventCandidates(settings, judged.join_trial_step)
      .find(candidate => !recent.has(digestOf(applyTreeSetting(settings, candidate))));
    return next === undefined ? 0 : fileTrial(next);
  }

  function fileRow(candidate: TreeSetting, status: TreeSettingTrialsRow["status"], reason: string) {
    const setting = encodeTreeSetting(candidate);
    return TreeSettingTrialsRowContract.schema.parse({
      date, run_id: runId, trial_id: createUuidV5(TRIAL_NAMESPACE, `${date} ${digestOf(settings)} ${setting}`),
      level: "event", setting, setting_digest: digestOf(applyTreeSetting(settings, candidate)),
      gain: null, gain_low: null, gain_high: null, status, reason,
    });
  }

  function refileTrial(row: TreeSettingTrialsRow, status: TreeSettingTrialsRow["status"], reason: string) {
    return TreeSettingTrialsRowContract.schema.parse({
      ...row, version: undefined, date, run_id: runId, gain: null, gain_low: null, gain_high: null, status, reason,
    });
  }

  async function candidateTrees(candidate: TreeSetting) {
    const applied = applyTreeSetting(settings, candidate);
    const trees = [];
    for (const { set, tree: current } of frozen) {
      trees.push({ set, current, candidate: await replayTreeSetting(set, applied, settings) });
    }
    return trees;
  }

  async function fileTrial(candidate: TreeSetting, why = ""): Promise<number> {
    let asked = 0;
    for (const { set, current, candidate: other } of await candidateTrees(candidate)) {
      const drawn = drawTreeCases({
        strata: [{ pool: "trial", name: "trial", size: 1,
          units: differingJoins(current, other).map(one => ({ key: treeCaseId(one), build: () => [one] })) }],
        quotas: [{ pool: "trial", name: "trial", quota: judged.trial_new_cases - asked }],
        window: set.window, date, runId, exclude, unmeasured,
      });
      asked += drawn.length;
      result.cases.push(...drawn);
    }
    result.trials.push(fileRow(candidate, "tried",
      `${why}waiting for its tune and holdout cases to be judged, ${asked} of them new`));
    return asked;
  }

  async function decideTrial(trial: TreeSettingTrialsRow, expired: boolean, limits: AdoptionLimits) {
    const setting = parseTreeSetting(trial.setting);
    const trees = await candidateTrees(setting);
    const judgedEvents = (answered: readonly AnsweredCase[]) =>
      answered.filter(held => !isTopicQuestion(held.judged.task));
    const tune = trees.find(held => held.set.window === "tune")!;
    const tuneCases = judgedEvents(tune.set.answered);
    const tuneLabels = labelsOfTree(tune.current);
    // Only a join judged to another event moves the wrong-join share.
    const different = tuneCases.filter(held => tallyCase(held.judged, tuneLabels).event_wrong !== undefined).length;
    const shortfall = tuneCases.length < judged.min_trial_cases
      ? `${tuneCases.length} of ${judged.min_trial_cases} judged tune cases`
      : different < limits.minDifferentCases
        ? `${different} of ${limits.minDifferentCases} judged tune cases of two events` : null;
    const changed = new Set(trees.flatMap(held => differingJoins(held.current, held.candidate)).map(treeCaseId));
    const pending = history.cases.some(row =>
      row.run_id === trial.run_id && changed.has(row.case_id) && !answers.has(row.case_id));
    // Until the trial expires, wait for enough judged cases and for the joins it changes to be answered.
    if (!expired && (shortfall !== null || pending)) return;
    const compared = new Map<string, ReturnType<typeof compareTallies>>();
    const weakest = { current: [] as number[], candidate: [] as number[] };
    for (const { set, current, candidate } of trees) {
      const answered = judgedEvents(set.answered);
      const [before, after] = [labelsOfTree(current), labelsOfTree(candidate)];
      compared.set(set.window, compareTallies(
        answered.map(held => tallyCase(held.judged, before)), answered.map(held => tallyCase(held.judged, after)),
        bootstrap));
      scored(answered, () => after, set.window, trial.setting_digest);
      weakest.current.push(...await listWeakestLinks(current, encode, prefixes.topic));
      weakest.candidate.push(...await listWeakestLinks(candidate, encode, prefixes.topic));
    }
    const tuneAgainstReference = compareTallies(
      tuneCases.map(held => tallyCase(held.judged, reference.get("tune")!)),
      tuneCases.map(held => tallyCase(held.judged, labelsOfTree(tune.candidate))), bootstrap);
    let decision = decideEventTrial({
      tune: compared.get("tune")!, tuneAgainstReference, holdout: compared.get("holdout")!,
      weakest: { current: measureMean(weakest.current, bootstrap), candidate: measureMean(weakest.candidate, bootstrap) },
      maxMissedJoinRise: limits.maxMissedRise, tuneDifferentCases: different,
      minDifferentCases: limits.minDifferentCases,
    });
    // A scorer must still clear its held-out gates on the joins judged since it was filed.
    if (decision.status === "active" && isScorerSetting(setting)) {
      const held = listScorerExamples(
        { cases: history.cases, answers, trials: history.trials }, input.scorerSettings, judged.holdout).holdout;
      const gate = checkJoinScorer(
        setting.join_scorer, held, input.scorerSettings, bootstrap, settings.tree.founder_floor, limits);
      decision = { ...decision, status: gate.passes ? "active" : "held", reason: gate.reason };
    }
    result.trials.push(TreeSettingTrialsRowContract.schema.parse({
      date, run_id: runId, trial_id: trial.trial_id, level: "event", setting: trial.setting,
      setting_digest: trial.setting_digest, ...decision,
      ...(shortfall === null ? {} : { status: "held", reason: `expired with ${shortfall}` }),
    }));
  }

  /** The newest adopted setting step is filed again each day, so it stays inside the lookback. */
  function carrySetting(level: MetricLevel, setting: TreeSetting) {
    if (result.trials.some(row => row.level === level && row.status === "active" && !holdsScorer(row))) return;
    const held = listLatestTrials(history.trials).filter(row => row.level === level && row.status === "active")
      .find(row => row.setting === encodeTreeSetting(setting));
    if (held !== undefined) result.trials.push(refileTrial(held, "active", "carried: the setting in force"));
  }

  /** So is the scorer in force, unless tonight adopted another or rolled it back. */
  function carryScorer(inForce: TreeSettingTrialsRow) {
    if (result.trials.some(row => row.trial_id === inForce.trial_id || (row.status === "active" && holdsScorer(row)))) {
      return;
    }
    result.trials.push(refileTrial(inForce, "active", "carried: the join scorer in force"));
  }
}

const holdsScorer = (row: TreeSettingTrialsRow) => isScorerSetting(parseTreeSetting(row.setting));

const isTopicQuestion = (task: AnsweredCase["judged"]["task"]) => task === "odd_event" || task === "duplicate_topic";

/** The questions where the candidate tree puts a cluster into another event than the tree in force, each measured. */
function differingJoins(current: CaseTree, candidate: CaseTree): CaseCandidate[] {
  const earlier = (held: CaseTree) => {
    const members = new Map(held.events.map(event => [event.event_id, event.group_ids]));
    return (groupId: string) => {
      const ids = members.get(held.eventOfGroup.get(groupId)!)!;
      return ids.slice(0, ids.indexOf(groupId));
    };
  };
  const [before, after] = [earlier(current), earlier(candidate)];
  return [...current.groups.keys()].flatMap(groupId => {
    const [was, now] = [before(groupId), after(groupId)];
    if (was[0] === now[0]) return [];
    return [[current, was, true] as const, [candidate, now, false] as const].flatMap(([held, members, joined]) =>
      members.length === 0 ? [] : [replayedJoinCase(held, groupId, members, joined)]);
  });
}
