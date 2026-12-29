/** How well does a tree agree with the judge's answers, and how sure is each score? */
import { createHash } from "node:crypto";
import { quantile, sampleWithReplacement } from "simple-statistics";
import { groupByLabel, isOddTask, parseGrouping, type TreeJudgeTask, type TreeSubjectRole } from "@idhazh/common-contracts";
import { measureExtrinsicQuality } from "../../cluster-stories/src/measure-cluster-quality";
import type { MetricValue } from "./build-metric-rows";
import { GAP_BUCKETS, gapBucket } from "./list-tree-candidates";

export type JudgedCase = {
  case_id: string;
  task: TreeJudgeTask;
  /** The inverse of the chance it was drawn, so a heavily sampled stratum does not count more than its share. */
  weight: number;
  day_gap: number;
  subjects: readonly { story_key: string; role: TreeSubjectRole }[];
  answer: string | null;
  answer_swapped: string | null;
  agreed: boolean;
  /** Set for a question about a merge or split the tree made or proposes, which scores only its precision. */
  revision?: "merge" | "split" | "proposal";
  /** Set for a fact_check of a why or how, which a model wrote rather than the parser read. */
  explained?: boolean;
  /** Set for a check of one report of a live event against its earliest one, which scores only that. */
  member?: boolean;
};
/** Which story cluster and which event a tree puts a story in. */
export type TreeLabels = { cluster: (key: string) => string | undefined; event: (key: string) => string | undefined };
/** What one case adds to each score's numerator and denominator. */
export type Tally = Partial<Record<string, [number, number]>>;
export type BootstrapOptions = { resamples: number; confidence: number; seed: string };
export type Comparison = { current: number; candidate: number; gain: number; low: number; high: number };

function addPartition(tally: Tally, level: "cluster" | "event", weight: number, pred: string[][], gold: string[][]) {
  const quality = measureExtrinsicQuality(pred, gold);
  const items = weight * gold.flat().length;
  tally[`${level}_bcp`] = [items * quality.b_cubed_precision, items];
  tally[`${level}_bcr`] = [items * quality.b_cubed_recall, items];
  return quality;
}

const REVISION_TALLIES = { merge: "event_merge", split: "event_split", proposal: "event_proposal" } as const;

export function tallyCase(judged: JudgedCase, labels: TreeLabels): Tally {
  const { task, weight, answer, revision } = judged;
  const of = (role: TreeSubjectRole) => judged.subjects.find(subject => subject.role === role)!.story_key;
  if (revision !== undefined) {
    if (!judged.agreed || answer === null || answer === "UNCLEAR") return {};
    // A merge or proposal is right when the report belongs to the other event; a split when it did not belong.
    const right = answer === (revision === "split" ? "NO" : "YES");
    return { [REVISION_TALLIES[revision]]: [right ? weight : 0, weight] };
  }
  if (judged.member) {
    if (!judged.agreed || answer === null || answer === "UNCLEAR") return {};
    return { member_wrong: [answer === "NO" ? weight : 0, weight] };
  }
  if (isOddTask(task)) {
    const right = [answer, judged.answer_swapped].filter(held => held === of("intruder")).length / 2;
    return { [task === "odd_story" ? "event_intruder" : "topic_intruder"]: [weight * right, weight] };
  }
  const keys = judged.subjects.map(subject => subject.story_key);
  if (task === "fact_check") {
    if (!judged.agreed || answer === null) return {};
    // A why or how is written from the reports, so one they do not state is unsupported; a parsed fact comes from the
    // full article, so reports that neither state nor deny it decide nothing.
    if (judged.explained) return { explanation: [answer === "YES" ? weight : 0, weight] };
    return answer === "UNCLEAR" ? {} : { fact: [answer === "YES" ? weight : 0, weight] };
  }
  if (!judged.agreed || answer === null || answer === "UNCLEAR") return {};
  if (task === "duplicate_topic") return { duplicate: [answer === "YES" ? weight : 0, weight] };
  // Held-out headlines of the topic count toward coverage; the nearest topic's count toward the names that cover both.
  if (task === "name_coverage") {
    const share = judged.subjects[0]!.role === "foil" ? "name_foil" : "name_cover";
    return { [share]: [answer === "YES" ? weight : 0, weight] };
  }
  if (task === "relation") return { edge: [answer === "YES" ? weight : 0, weight] };
  if (task === "pill_check") return { pill: [answer === "YES" ? weight : 0, weight] };
  // A story the tree no longer holds says nothing about the tree.
  if (keys.some(key => labels.cluster(key) === undefined || labels.event(key) === undefined)) return {};
  const together = (level: keyof TreeLabels, a: string, b: string) => labels[level](a) === labels[level](b);
  const tally: Tally = {};
  if (task === "same_occurrence") {
    const joined = together("cluster", of("first"), of("second"));
    const same = answer === "YES";
    if (joined) tally.mate = [same ? weight : 0, weight];
    tally[same ? "cluster_missed" : "cluster_wrong"] = [joined === same ? 0 : weight, weight];
  } else if (task === "event_join") {
    const [report, founder] = [of("new_report"), of("founder")];
    const joined = together("event", report, founder);
    const same = answer === "YES";
    const name = same ? "event_missed" : "event_wrong";
    tally[name] = tally[`${name}_gap_${gapBucket(judged.day_gap)}`] = [joined === same ? 0 : weight, weight];
    const pair = (one: boolean) => one ? [[report, founder]] : [[report], [founder]];
    addPartition(tally, "event", weight, pair(joined), pair(same));
  } else {
    const grouping = parseGrouping(answer);
    addPartition(tally, "cluster", weight, groupByLabel(keys, key => labels.cluster(key)!), grouping.occurrences);
    const pred = groupByLabel(keys, key => labels.event(key)!);
    const quality = addPartition(tally, "event", weight, pred, grouping.events);
    const clusters = weight * (grouping.events.length + pred.length);
    tally.event_ceaf = [clusters * quality.ceaf_e_f1, clusters];
    tally.event_count = [weight * pred.length, weight * grouping.events.length];
  }
  return tally;
}

const SHARES: Record<string, string> = {
  cluster_b_cubed_precision: "cluster_bcp", cluster_b_cubed_recall: "cluster_bcr", cluster_mate_precision: "mate",
  cluster_wrong_join_share: "cluster_wrong", cluster_missed_join_share: "cluster_missed",
  event_b_cubed_precision: "event_bcp", event_b_cubed_recall: "event_bcr", event_ceaf_e_f1: "event_ceaf",
  event_count_ratio: "event_count", event_wrong_join_share: "event_wrong", event_missed_join_share: "event_missed",
  ...Object.fromEntries(GAP_BUCKETS.flatMap(gap => [
    [`event_wrong_join_share_gap_${gap}`, `event_wrong_gap_${gap}`],
    [`event_missed_join_share_gap_${gap}`, `event_missed_gap_${gap}`],
  ])),
  event_intruder_accuracy: "event_intruder", topic_intruder_accuracy: "topic_intruder", topic_duplicate_share: "duplicate",
  topic_name_coverage: "name_cover", topic_name_foil_share: "name_foil",
  event_merge_precision: "event_merge", event_split_precision: "event_split",
  event_merge_proposal_precision: "event_proposal",
  event_member_wrong_join_share: "member_wrong",
  event_edge_precision: "edge", pill_precision: "pill", event_fact_precision: "fact",
  event_explanation_support: "explanation",
};
const F_SCORES: Record<string, { precision: string; recall: string; beta: number }> = {
  cluster_b_cubed_f05: { precision: "cluster_bcp", recall: "cluster_bcr", beta: 0.5 },
  event_b_cubed_f1: { precision: "event_bcp", recall: "event_bcr", beta: 1 },
};

export function measureTallies(tallies: readonly Tally[]): MetricValue[] {
  const totals = new Map<string, [number, number]>();
  for (const tally of tallies) {
    for (const [name, value] of Object.entries(tally)) {
      const total = totals.get(name) ?? [0, 0];
      totals.set(name, [total[0] + value![0], total[1] + value![1]]);
    }
  }
  const shares = Object.entries(SHARES).flatMap(([metric_id, name]) => {
    const [numerator, denominator] = totals.get(name) ?? [0, 0];
    return denominator > 0 ? [{ metric_id, numerator, denominator }] : [];
  });
  const scores = Object.entries(F_SCORES).flatMap(([metric_id, { precision, recall, beta }]) => {
    const [p, r] = [totals.get(precision), totals.get(recall)];
    if (p === undefined || r === undefined || p[1] === 0 || r[1] === 0) return [];
    const [P, R] = [p[0] / p[1], r[0] / r[1]];
    const value = beta * beta * P + R === 0 ? 0 : (1 + beta * beta) * P * R / (beta * beta * P + R);
    return [{ metric_id, numerator: value * p[1], denominator: p[1] }];
  });
  return [...shares, ...scores];
}

/** A stream of numbers in [0, 1) that the seed fixes, so a re-run draws the same resamples. */
function seededRandom(seed: string) {
  let block = Buffer.alloc(0), at = 0, counter = 0;
  return () => {
    if (at === block.length) [block, at] = [createHash("sha256").update(`${seed}:${counter++}`).digest(), 0];
    at += 4;
    return block.readUInt32BE(at - 4) / 2 ** 32;
  };
}

function resampleIndexes(size: number, options: BootstrapOptions): number[][] {
  const indexes = Array.from({ length: size }, (_, index) => index);
  const random = seededRandom(options.seed);
  return Array.from({ length: options.resamples }, () => sampleWithReplacement(indexes, size, random));
}

const bounds = (values: number[], confidence: number) => ({
  low: quantile(values, (1 - confidence) / 2), high: quantile(values, (1 + confidence) / 2),
});

const valueOf = (values: readonly MetricValue[]) =>
  new Map(values.map(value => [value.metric_id, value.numerator / value.denominator]));

/** Each score with the interval of its values over resampled cases. */
export function measureWithIntervals(tallies: readonly Tally[], options: BootstrapOptions): MetricValue[] {
  const scored = tallies.filter(tally => Object.keys(tally).length > 0);
  const samples = resampleIndexes(scored.length, options)
    .map(indexes => valueOf(measureTallies(indexes.map(index => scored[index]!))));
  return measureTallies(scored).map(value => {
    const seen = samples.flatMap(sample => sample.has(value.metric_id) ? [sample.get(value.metric_id)!] : []);
    return seen.length === 0 ? value : { ...value, interval: bounds(seen, options.confidence) };
  });
}

/**
 * Candidate less current, resampled together when both sides answered the same cases, apart when each side asked its
 * own. A higher score is better for every veto, so the count ratio is scored by how far it sits from 1.
 */
export function compareTallies(
  current: readonly Tally[], candidate: readonly Tally[], options: BootstrapOptions, paired = true,
): Map<string, Comparison> {
  if (paired && current.length !== candidate.length) throw new Error("A paired comparison needs the same cases on both sides");
  const scores = (tallies: readonly Tally[]) => new Map([...valueOf(measureTallies(tallies))].map(
    ([metric, value]) => [metric, metric === "event_count_ratio" ? -Math.abs(Math.log(value)) : value]));
  const drawnBefore = resampleIndexes(current.length, options);
  const drawnAfter = paired ? drawnBefore : resampleIndexes(candidate.length, { ...options, seed: `${options.seed}|candidate` });
  const samples = drawnBefore.map((indexes, at) => [
    scores(indexes.map(index => current[index]!)), scores(drawnAfter[at]!.map(index => candidate[index]!))] as const);
  const [before, after] = [scores(current), scores(candidate)];
  return new Map([...before].flatMap(([metric, value]) => {
    if (!after.has(metric)) return [];
    const gains = samples.flatMap(([a, b]) => a.has(metric) && b.has(metric) ? [b.get(metric)! - a.get(metric)!] : []);
    if (gains.length === 0) return [];
    return [[metric, { current: value, candidate: after.get(metric)!, gain: after.get(metric)! - value,
      ...bounds(gains, options.confidence) }] as const];
  }));
}

/** The mean of per-item values and the interval of that mean over resampled items. */
export function measureMean(values: readonly number[], options: BootstrapOptions) {
  if (values.length === 0) return null;
  const mean = (held: readonly number[]) => held.reduce((total, value) => total + value, 0) / held.length;
  const samples = resampleIndexes(values.length, options).map(indexes => mean(indexes.map(index => values[index]!)));
  return { mean: mean(values), ...bounds(samples, options.confidence) };
}
