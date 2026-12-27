/** What does one topic run score, draw and try on the topic tree from the judge's answers? */
import { createHash } from "node:crypto";
import type {
  PlantedTreeCase, TopicMetricsRow, TopicTreeCasesRow, TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import { TreeSettingTrialsRowContract } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createUuidV5 } from "@idhazh/ledger-file-writer";
import { buildMetricRows } from "./build-metric-rows";
import {
  applyTreeSetting, decideEventTrial, encodeTreeSetting, listEventCandidates, listLatestTrials, readSettingInForce,
  type TreeSetting,
} from "./decide-tree-trial";
import type { JudgedSettings } from "./declare-quality-settings";
import type { Story, TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { digestTreeSetting } from "./digest-tree-setting";
import { drawTreeCases, listPlantedRows, treeCaseId } from "./draw-tree-cases";
import { freezeReplaySet, labelsOfTree, type ReplaySet } from "./freeze-replay-set";
import { listNameStrata } from "./list-name-cases";
import {
  joinCase, listBlockStrata, listJoinStrata, listPairStrata, listTopicStrata, type CaseCandidate,
} from "./list-tree-candidates";
import { frozenQuotas, liveQuotas } from "./plan-tree-draw";
import {
  labelsOfRow, listAnsweredCases, listContradictions, resolveVerdicts, utcDayBefore,
  type AnsweredCase, type readTreeHistory,
} from "./read-judged-cases";
import { listMapGroups, listWeakestLinks, replayTreeSetting, type Encode, type ReplayedTree } from "./replay-tree-setting";
import {
  compareTallies, measureMean, measureWithIntervals, tallyCase, type TreeLabels,
} from "./score-reference-groups";

// A namespace constant: a trial keeps one id from the night it is filed to the night it is decided.
const TRIAL_NAMESPACE = "c1f2a7d4-3b8e-4e59-9a6c-0d5b8f2e7a31";

export type TreeJudging = { metrics: TopicMetricsRow[]; cases: TopicTreeCasesRow[]; trials: TreeSettingTrialsRow[] };

export type TreeJudgingInput = {
  map: TopicMap;
  settings: TrackTopicsSettings;
  judged: JudgedSettings;
  registry: TopicMetricsRegistry;
  planted: readonly PlantedTreeCase[];
  history: Awaited<ReturnType<typeof readTreeHistory>>;
  date: string;
  runId: string;
  encode: Encode;
  readStories: (days: { from: string; to: string }) => Promise<Story[]>;
};

export async function runTreeJudging(input: TreeJudgingInput): Promise<TreeJudging> {
  const { map, judged, registry, history, date, runId, encode } = input;
  const inForce = readSettingInForce(history.trials);
  const settings = applyTreeSetting(input.settings, inForce);
  const prefixes = { topic: settings.encoder.topic_prefix, event: settings.encoder.event_prefix };
  const digestOf = (held: TrackTopicsSettings) => digestTreeSetting(map.recipe, held);
  const bootstrap = { ...judged.bootstrap, seed: date };
  const answers = resolveVerdicts(history.cases, history.verdicts);
  const exclude = new Set([
    ...answers.keys(),
    ...history.cases.filter(row => row.date > utcDayBefore(date, judged.redraw_after_days)).map(row => row.case_id),
  ]);
  const result: TreeJudging = { metrics: [], cases: [], trials: [] };

  const scored = (answered: readonly AnsweredCase[], labels: (held: AnsweredCase) => TreeLabels,
    population: "live" | "tune" | "holdout", settingDigest: string) => {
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
  const lagDay = utcDayBefore(date, judged.verdict_lag_days);
  const live = listAnsweredCases(history.cases, answers, "live");
  scored(live.filter(held => held.verdict.date === lagDay), held => labelsOfRow(held.row), "live", digestOf(settings));

  const tree = replayTreeSetting(await listMapGroups(map, encode, prefixes.event), settings.events);
  const floor = settings.events.anchored_similarity;
  const related = floor - judged.rejection_margin;
  const contradictions = listContradictions(live);
  result.cases.push(...drawTreeCases({
    strata: [
      ...listJoinStrata(tree, floor, judged), ...listPairStrata(tree, related, judged),
      ...listBlockStrata(tree, related, judged, contradictions), ...listTopicStrata(map, tree, date),
      ...listNameStrata(map, date, settings.labels.audit_share),
    ],
    quotas: liveQuotas(registry, judged, contradictions.length), window: "live", date, runId, exclude,
  }));

  const frozen: { set: ReplaySet; tree: ReplayedTree }[] = [];
  for (const window of ["tune", "holdout"] as const) {
    const set = await freezeReplaySet({
      window, days: judged[window], readStories: input.readStories, encode, prefixes, cases: history.cases, answers,
    });
    if (set.groups.length === 0) continue;
    const replayed = replayTreeSetting(set.groups, settings.events);
    frozen.push({ set, tree: replayed });
    result.cases.push(...drawTreeCases({
      strata: [...listJoinStrata(replayed, floor, judged), ...listBlockStrata(replayed, related, judged)],
      quotas: frozenQuotas(registry, judged, judged.frozen_nightly[`${window}_joins`], judged.frozen_nightly[`${window}_blocks`]),
      window, date, runId, exclude,
    }));
    const labels = labelsOfTree(replayed);
    scored(set.answered, () => labels, window, digestOf(settings));
  }
  if (frozen.length === 2) await runEventTrials();
  if (inForce !== null) carrySetting(inForce);
  if (result.cases.length > 0) result.cases.push(...listPlantedRows(input.planted, date, runId));
  return result;

  /** Decide the waiting trial once its cases are answered, or file the next one and ask its new cases. */
  async function runEventTrials() {
    const latest = listLatestTrials(history.trials).filter(row => row.level === "event");
    const expired = utcDayBefore(date, judged.trial_expiry_days);
    const waiting = latest.find(row => row.status === "tried");
    if (waiting !== undefined) {
      await decideTrial(waiting, waiting.date <= expired);
      return;
    }
    const recent = new Set(latest.filter(row => row.date > expired).map(row => row.setting_digest));
    const next = listEventCandidates(settings.events, judged.join_trial_step)
      .find(candidate => !recent.has(digestOf(applyTreeSetting(settings, candidate))));
    if (next !== undefined) fileTrial(next);
  }

  function candidateTrees(candidate: TreeSetting) {
    const events = applyTreeSetting(settings, candidate).events;
    return frozen.map(({ set, tree: current }) => ({ set, current, candidate: replayTreeSetting(set.groups, events) }));
  }

  function fileTrial(candidate: TreeSetting) {
    const digest = digestOf(applyTreeSetting(settings, candidate));
    let asked = 0;
    for (const { set, current, candidate: other } of candidateTrees(candidate)) {
      const drawn = drawTreeCases({
        strata: [{ pool: "trial", name: "trial", size: 1,
          units: differingJoins(current, other).map(one => ({ key: treeCaseId(one), build: () => [one] })) }],
        quotas: [{ pool: "trial", name: "trial", quota: judged.trial_new_cases - asked }],
        window: set.window, date, runId, exclude,
      });
      asked += drawn.length;
      result.cases.push(...drawn);
    }
    const setting = encodeTreeSetting(candidate);
    result.trials.push(TreeSettingTrialsRowContract.schema.parse({
      date, run_id: runId, trial_id: createUuidV5(TRIAL_NAMESPACE, `${date} ${digestOf(settings)} ${setting}`),
      level: "event", setting, setting_digest: digest, gain: null, gain_low: null, gain_high: null, status: "tried",
      reason: `waiting for its tune and holdout cases to be judged, ${asked} of them new`,
    }));
  }

  async function decideTrial(trial: TreeSettingTrialsRow, expired: boolean) {
    const trees = candidateTrees(JSON.parse(trial.setting) as TreeSetting);
    const judgedCount = trees.find(held => held.set.window === "tune")!.set.answered.length;
    const changed = new Set(trees.flatMap(held => differingJoins(held.current, held.candidate)).map(treeCaseId));
    const pending = history.cases.some(row =>
      row.run_id === trial.run_id && changed.has(row.case_id) && !answers.has(row.case_id));
    const tooFew = judgedCount < judged.min_trial_cases;
    // Until the trial expires, wait for enough judged cases and for the joins it changes to be answered.
    if (!expired && (tooFew || pending)) return;
    const compared = new Map<string, ReturnType<typeof compareTallies>>();
    const weakest = { current: [] as number[], candidate: [] as number[] };
    for (const { set, current, candidate } of trees) {
      const [before, after] = [labelsOfTree(current), labelsOfTree(candidate)];
      compared.set(set.window, compareTallies(
        set.answered.map(held => tallyCase(held.judged, before)), set.answered.map(held => tallyCase(held.judged, after)),
        bootstrap));
      scored(set.answered, () => after, set.window, trial.setting_digest);
      weakest.current.push(...await listWeakestLinks(current, encode, prefixes.topic));
      weakest.candidate.push(...await listWeakestLinks(candidate, encode, prefixes.topic));
    }
    const decision = decideEventTrial({
      tune: compared.get("tune")!, holdout: compared.get("holdout")!,
      weakest: { current: measureMean(weakest.current, bootstrap), candidate: measureMean(weakest.candidate, bootstrap) },
    });
    result.trials.push(TreeSettingTrialsRowContract.schema.parse({
      date, run_id: runId, trial_id: trial.trial_id, level: "event", setting: trial.setting,
      setting_digest: trial.setting_digest, ...decision, ...(tooFew
        ? { status: "held", reason: `expired with ${judgedCount} of ${judged.min_trial_cases} judged tune cases` } : {}),
    }));
  }

  /** The newest adopted setting is filed again each day, so it stays inside the lookback. */
  function carrySetting(setting: TreeSetting) {
    if (result.trials.some(row => row.status === "active")) return;
    const held = listLatestTrials(history.trials).filter(row => row.status === "active")
      .find(row => row.setting === encodeTreeSetting(setting));
    if (held === undefined) return;
    result.trials.push(TreeSettingTrialsRowContract.schema.parse({
      ...held, version: undefined, date, run_id: runId, gain: null, gain_low: null, gain_high: null,
      reason: "carried: the setting in force",
    }));
  }
}

/** The questions where the candidate tree puts a cluster into another event than the tree in force. */
function differingJoins(current: ReplayedTree, candidate: ReplayedTree): CaseCandidate[] {
  const earlier = (held: ReplayedTree) => {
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
    return [[current, was, 1] as const, [candidate, now, 0] as const].flatMap(([held, members, joined]) =>
      members.length === 0 ? [] : [joinCase(held, groupId, members, [{ name: "joined", value: joined }])]);
  });
}
