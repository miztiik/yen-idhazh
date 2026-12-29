/** Which topic setting trial waits on the judge tonight, what does it ask, and what did its answers decide? */
import { createHash } from "node:crypto";
import {
  TreeSettingTrialsRowContract, type MetricPopulation, type TopicTreeCasesRow, type TopicTreeVerdictsRow,
  type TreeSettingTrialsRow,
} from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { createUuidV5 } from "@idhazh/ledger-file-writer";
import { assignTopicHeirs } from "./assign-topic-heirs";
import { clusterStoryVectors } from "./cluster-story-vectors";
import { meanVector } from "./compare-vectors";
import { applyTreeSetting, encodeTreeSetting, listLatestTrials, parseTreeSetting, type TreeSetting } from "./decide-tree-trial";
import { decideTopicTrial, listTopicCandidates } from "./decide-topic-trial";
import type { JudgedSettings } from "./declare-quality-settings";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { drawTreeCases, treeCaseId } from "./draw-tree-cases";
import type { ReplaySet } from "./freeze-replay-set";
import { listTopicStrata, type CaseCandidate, type TopicLayout } from "./list-tree-candidates";
import { utcDayBefore, type AnsweredCase } from "./read-judged-cases";
import { reduceStoryVectors } from "./reduce-story-vectors";
import { storyKey, type ReplayedTree } from "./replay-tree-setting";
import { compareTallies, tallyCase, type BootstrapOptions, type TreeLabels } from "./score-reference-groups";

// A namespace constant: a trial keeps one id from the night it is filed to the night it is decided.
const TOPIC_TRIAL_NAMESPACE = "8e0b5f8a-61e2-4b0a-9a59-2f4f7c3d9b14";
const SIDES = ["current", "candidate"] as const;
type SideName = typeof SIDES[number];

export type FrozenWindow = { set: ReplaySet; tree: ReplayedTree };
type Scored = Pick<AnsweredCase, "judged" | "verdict">;
type Question = { window: ReplaySet["window"]; side: SideName; case_id: string; candidate: CaseCandidate };
type Topics = { id: string; event_ids: string[] }[];
type Side = { layout: TopicLayout; topics: Topics; unplaced: number };

export type TopicTrialInput = {
  trials: readonly TreeSettingTrialsRow[];
  frozen: readonly FrozenWindow[];
  /** The settings in force. */
  settings: TrackTopicsSettings;
  judged: JudgedSettings;
  registry: TopicMetricsRegistry;
  answers: ReadonlyMap<string, TopicTreeVerdictsRow>;
  /** Questions answered, waiting or drawn this run; drawn ones are added. */
  exclude: Set<string>;
  /** Questions this trial may still ask tonight. */
  budget: number;
  date: string;
  runId: string;
  signal: AbortSignal;
  bootstrap: BootstrapOptions;
  digestOf: (settings: TrackTopicsSettings) => string;
  score: (answered: readonly Scored[], labels: () => TreeLabels, population: MetricPopulation, digest: string) => void;
};

const NO_LABELS: TreeLabels = { cluster: () => undefined, event: () => undefined };

const rank = (seed: string, id: string) => createHash("sha256").update(`${seed}|${id}`).digest("hex");

/** One window's events, each with the mean topic vector of the stories that count for it. */
function windowEvents({ set, tree }: FrozenWindow) {
  const groups = tree.groups;
  return tree.events.map(event => {
    const counted = tree.contributing.get(event.event_id) ?? [];
    const stories = event.group_ids.flatMap(id => groups.get(id)!.stories);
    return {
      event,
      story_ids: counted,
      stories: stories.length,
      first_at: Math.min(...event.group_ids.map(id => groups.get(id)!.first_at)),
      vector: meanVector(counted.map(id => set.vectorsOf(id).topic)),
    };
  }).filter(row => row.vector.length > 0);
}

function layoutSide(
  events: ReturnType<typeof windowEvents>, labels: readonly number[],
): Side {
  const held = new Map<number, number[]>();
  labels.forEach((label, row) => {
    if (label >= 0) held.set(label, [...held.get(label) ?? [], row]);
  });
  const ordered = [...held.values()].map(rows => ({
    rows, key: rows.map(row => events[row]!.event.event_id).sort()[0]!,
  })).sort((a, b) => a.key.localeCompare(b.key));
  const topicOf = new Map(ordered.flatMap(({ rows }, index) => rows.map(row => [row, index] as const)));
  const stories = events.reduce((total, row) => total + row.stories, 0);
  const unplaced = events.reduce((total, row, index) => total + (topicOf.has(index) ? 0 : row.stories), 0);
  return {
    layout: {
      topics: ordered.map(({ rows, key }, index) =>
        ({ topic_id: index, topic_key: key, centroid: meanVector(rows.map(row => events[row]!.vector)) })),
      events: events.map(({ event, story_ids }, row) => ({
        event_id: event.event_id, topic_id: topicOf.get(row) ?? -1, group_ids: event.group_ids,
        central_group_id: event.central_group_id, story_ids,
      })),
    },
    topics: ordered.map(({ rows, key }) => ({ id: key, event_ids: rows.map(row => events[row]!.event.event_id) })),
    unplaced: stories === 0 ? 0 : unplaced / stories,
  };
}

/** The odd-one-out and duplicate questions a side asks, the same ones every night for one trial, each once. */
function sideQuestions(side: Side, tree: ReplayedTree, trialId: string, judged: JudgedSettings): CaseCandidate[] {
  const strata = listTopicStrata(side.layout, tree, trialId);
  const sample = (name: string, size: number) => [...new Map(strata.filter(stratum => stratum.name === name)
    .flatMap(stratum => stratum.units.flatMap(unit => unit.build()))
    .map(one => [treeCaseId(one), one] as const))]
    .sort(([a], [b]) => rank(trialId, a).localeCompare(rank(trialId, b)))
    .slice(0, size).map(([, one]) => one);
  return [...sample("odd_event", judged.min_trial_cases), ...sample("duplicate", judged.topic_trial_duplicate_cases)];
}

/** The same questions, the same UMAP projection and seeds, so a later night rebuilds what an earlier one asked. */
async function askTrial(input: TopicTrialInput, trialId: string, candidate: TreeSetting) {
  const windows = [];
  for (const frozen of input.frozen) {
    const events = windowEvents(frozen);
    const reduced = await reduceStoryVectors(events.map(row => row.vector), input.settings.topics.umap, input.signal);
    const sides = Object.fromEntries(SIDES.map(name => {
      const { hdbscan } = (name === "current" ? input.settings : applyTreeSetting(input.settings, candidate)).topics;
      return [name, layoutSide(events, clusterStoryVectors(reduced, hdbscan).labels)];
    })) as Record<SideName, Side>;
    const questions: Question[] = SIDES.flatMap(side => sideQuestions(sides[side], frozen.tree, trialId, input.judged)
      .map(one => ({ window: frozen.set.window, side, case_id: treeCaseId(one), candidate: one })));
    const firstSeen = new Map(events.map(row => [row.event.event_id, row.first_at]));
    windows.push({ window: frozen.set.window, sides, questions, firstSeen });
  }
  return windows;
}

/** The share of the current topics whose ID one of the candidate's topics would keep. */
function keptShare(current: Topics, candidate: Topics, firstSeen: ReadonlyMap<string, number>): number {
  if (current.length === 0) return 1;
  const { ids } = assignTopicHeirs({
    saved: current, groups: candidate.map(topic => topic.event_ids), firstSeenOf: id => firstSeen.get(id)!,
    baseSnapshotId: null,
  });
  const kept = new Set(ids);
  return current.filter(topic => kept.has(topic.id)).length / current.length;
}

function answeredQuestion({ case_id, candidate }: Question, answers: TopicTrialInput["answers"]): Scored[] {
  const verdict = answers.get(case_id);
  if (verdict === undefined) return [];
  return [{ verdict, judged: {
    case_id, task: candidate.task, weight: 1, day_gap: candidate.day_gap,
    subjects: candidate.subjects.map(subject => ({ story_key: storyKey(subject.story), role: subject.role })),
    answer: verdict.answer, answer_swapped: verdict.answer_swapped, agreed: verdict.readings_agree,
  } }];
}

/** At most `budget` new questions, shared between the two windows and each window's two sides. */
function drawQuestions(input: TopicTrialInput, questions: readonly Question[]): TopicTreeCasesRow[] {
  const windows = [...new Set(questions.map(one => one.window))].sort();
  let left = input.budget;
  return windows.flatMap((window, at) => {
    const share = Math.ceil(left / (windows.length - at));
    const drawn = drawTreeCases({
      strata: SIDES.map(side => ({
        pool: "topic_trial", name: side, size: 1, units: questions.filter(one => one.window === window && one.side === side)
          .map(one => ({ key: one.case_id, build: () => [one.candidate] })),
      })),
      quotas: [
        { pool: "topic_trial", name: "current", quota: Math.ceil(share / 2) },
        { pool: "topic_trial", name: "candidate", quota: Math.floor(share / 2) },
      ],
      window, date: input.date, runId: input.runId, exclude: input.exclude,
    });
    left -= drawn.length;
    return drawn;
  });
}

export async function runTopicTrials(
  input: TopicTrialInput,
): Promise<{ cases: TopicTreeCasesRow[]; trials: TreeSettingTrialsRow[] }> {
  const { judged, settings, date, runId, digestOf } = input;
  const latest = listLatestTrials(input.trials).filter(row => row.level === "topic");
  const expired = utcDayBefore(date, judged.trial_expiry_days);
  const waiting = latest.find(row => row.status === "tried");
  if (!judged.topic_trials) {
    return { cases: [], trials: waiting === undefined ? [] : [TreeSettingTrialsRowContract.schema.parse({
      ...waiting, version: undefined, date, run_id: runId, gain: null, gain_low: null, gain_high: null,
      status: "held", reason: "topic setting trials are switched off",
    })] };
  }
  const recent = new Set(latest.filter(row => row.date > expired).map(row => row.setting_digest));
  const next = waiting ? parseTreeSetting(waiting.setting) : listTopicCandidates(settings.topics)
    .find(candidate => !recent.has(digestOf(applyTreeSetting(settings, candidate))));
  if (next === undefined) return { cases: [], trials: [] };

  const setting = encodeTreeSetting(next);
  const trialId = waiting?.trial_id ?? createUuidV5(TOPIC_TRIAL_NAMESPACE, `${date} ${digestOf(settings)} ${setting}`);
  const windows = await askTrial(input, trialId, next);
  const questions = windows.flatMap(window => window.questions);
  const pending = questions.filter(one => !input.answers.has(one.case_id));
  const row = (status: TreeSettingTrialsRow["status"], reason: string, gains: Partial<TreeSettingTrialsRow> = {}) =>
    TreeSettingTrialsRowContract.schema.parse({
      date, run_id: runId, trial_id: trialId, level: "topic", setting,
      setting_digest: waiting?.setting_digest ?? digestOf(applyTreeSetting(settings, next)),
      gain: null, gain_low: null, gain_high: null, ...gains, status, reason,
    });

  if (waiting !== undefined && (waiting.date <= expired || pending.length === 0)) {
    return { cases: [], trials: [decide(input, waiting, windows, row)] };
  }
  const cases = drawQuestions(input, pending);
  // A clustering too small to ask about is not worth a trial.
  if (waiting !== undefined || pending.length === 0) return { cases, trials: [] };
  return { cases, trials: [row("tried", `waiting for ${pending.length} intruder and duplicate answers`)] };
}

function decide(
  input: TopicTrialInput, waiting: TreeSettingTrialsRow, windows: Awaited<ReturnType<typeof askTrial>>,
  row: (status: TreeSettingTrialsRow["status"], reason: string, gains?: Partial<TreeSettingTrialsRow>) => TreeSettingTrialsRow,
): TreeSettingTrialsRow {
  const { judged, settings, answers, bootstrap } = input;
  const candidateDigest = waiting.setting_digest;
  const compared = new Map<string, ReturnType<typeof compareTallies>>();
  let fewest = Number.POSITIVE_INFINITY;
  for (const { window, questions } of windows) {
    const scored = SIDES.map(side => questions.filter(one => one.side === side)
      .flatMap(one => answeredQuestion(one, answers)));
    input.score(scored[0]!, () => NO_LABELS, window, input.digestOf(settings));
    input.score(scored[1]!, () => NO_LABELS, window, candidateDigest);
    const [current, candidate] = scored.map(side => side.map(held => tallyCase(held.judged, NO_LABELS)));
    compared.set(window, compareTallies(current!, candidate!, bootstrap, false));
    if (window === "tune") {
      for (const side of scored) fewest = Math.min(fewest, side.filter(held => held.judged.task === "odd_event").length);
    }
  }
  const tune = windows.find(held => held.window === "tune")!;
  const decision = decideTopicTrial({
    tune: compared.get("tune")!, holdout: compared.get("holdout")!,
    unplaced: windows.map(held => ({ current: held.sides.current.unplaced, candidate: held.sides.candidate.unplaced })),
    band: input.registry.metrics.find(metric => metric.id === "outlier_share")?.target ?? null,
    retention: keptShare(tune.sides.current.topics, tune.sides.candidate.topics, tune.firstSeen),
    minRetention: judged.topic_trial_min_retention,
  });
  const gains = { gain: decision.gain, gain_low: decision.gain_low, gain_high: decision.gain_high };
  if (fewest < judged.min_trial_cases) {
    return row("held", `ended with ${fewest} of ${judged.min_trial_cases} judged tune intruder questions`, gains);
  }
  return row(decision.status, decision.reason, gains);
}
