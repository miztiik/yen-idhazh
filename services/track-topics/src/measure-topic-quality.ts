/** What do a topic map's own counts say about its quality, and which targets do they meet? */
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import type { MetricValue } from "./build-metric-rows";
import { cosine } from "./compare-vectors";
import {
  MeasureIdSchema,
  type MeasureId, type QualityMeasure, type StoryEvent, type StoryGroup, type Topic, type TopicMap, type TopicMetrics,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";

const share = (part: number, whole: number) => whole === 0 ? 0 : part / whole;

export type MeasureTargets = Partial<Record<MeasureId, { at_least?: number | undefined; at_most?: number | undefined }>>;

/** The registry's target for each map check it collects, and the settings' for the checks it does not. */
export function readMeasureTargets(
  registry: TopicMetricsRegistry, mapOnly: TrackTopicsSettings["quality"]["targets"],
): MeasureTargets {
  const collected = new Map(registry.metrics.map(metric => [metric.id, metric.target]));
  return Object.fromEntries(MeasureIdSchema.options.flatMap(id => {
    const target = collected.has(id) ? collected.get(id) : (mapOnly as MeasureTargets)[id];
    return target ? [[id, target]] : [];
  }));
}

/** Pairs of stories inside one topic that are near copies, or related but not copies. */
export function countSimilarPairs(
  topicVectors: readonly (readonly (readonly number[])[])[],
  bands: Pick<TrackTopicsSettings["quality"], "near_copy_similarity" | "related_similarity">,
) {
  let near_copy_pairs = 0, related_pairs = 0;
  for (const vectors of topicVectors) {
    for (let i = 0; i < vectors.length; i++) {
      for (let j = i + 1; j < vectors.length; j++) {
        const similarity = cosine(vectors[i]!, vectors[j]!);
        if (similarity >= bands.near_copy_similarity) near_copy_pairs++;
        else if (similarity >= bands.related_similarity) related_pairs++;
      }
    }
  }
  return { near_copy_pairs, related_pairs };
}

export function measureTopicQuality(input: {
  groups: readonly StoryGroup[];
  topics: readonly Topic[];
  events: readonly StoryEvent[];
  scores: Pick<TopicMetrics, "silhouette" | "dbcv" | "coherence_cv">;
  pairs: Pick<TopicMetrics, "near_copy_pairs" | "related_pairs">;
  arrivals: Pick<TopicMetrics, "new_story_groups" | "new_unassigned_share">;
  skipped: number;
}): TopicMetrics {
  const stories = input.groups.reduce((total, group) => total + group.story_ids.length, 0);
  const outliers = input.groups.filter(group => group.topic_id === -1)
    .reduce((total, group) => total + group.story_ids.length, 0);
  const words = input.topics.flatMap(topic => topic.keywords.slice(0, 10).map(keyword => keyword.term.toLowerCase()));
  return {
    stories,
    story_groups: input.groups.length,
    topics: input.topics.length,
    events: input.events.length,
    multi_report_events: input.events.filter(event => event.story_ids.length > 1).length,
    outlier_share: share(outliers, stories),
    largest_topic_share: share(Math.max(0, ...input.topics.map(topic => topic.story_count)), stories),
    keyword_diversity: share(new Set(words).size, words.length),
    ...input.scores,
    ...input.pairs,
    ...input.arrivals,
    skipped_stories: input.skipped,
  };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** The model replies one map holds: topic names and event digests, and how many were usable or passed. */
function countReplies(map: Pick<TopicMap, "topics" | "events">) {
  const labelled = map.topics.filter(topic => topic.label_reason !== "not_labelled");
  const digests = map.events.flatMap(event => event.digest === null ? [] : [event.digest]);
  const unusable = labelled.filter(topic => topic.label_reason === "unusable_reply").length
    + digests.filter(digest => digest.reasons.includes("unusable_reply")).length;
  return {
    replies: labelled.length + digests.length,
    usable: labelled.length + digests.length - unusable,
    digests: digests.length,
    passed: digests.filter(digest => !digest.fallback).length,
  };
}

/** The map's own counts as metric values. */
export function listTopicValues(map: TopicMap): MetricValue[] {
  const { metrics } = map;
  const stories = map.story_groups.reduce((total, group) => total + group.story_ids.length, 0);
  const unplaced = map.story_groups.filter(group => group.topic_id === -1)
    .reduce((total, group) => total + group.story_ids.length, 0);
  const replies = countReplies(map);
  const values: [string, number | null, number][] = [
    ["topics", map.topics.length, 1],
    ["outlier_share", unplaced, stories],
    ["largest_topic_share", Math.max(0, ...map.topics.map(topic => topic.story_count)), stories],
    ["dbcv", metrics.dbcv, 1],
    ["new_unassigned_share", metrics.new_unassigned_share === null ? null
      : Math.round(metrics.new_unassigned_share * metrics.new_story_groups), metrics.new_story_groups],
    ["label_parse_rate", replies.usable, replies.replies],
    ["digest_pass_rate", replies.passed, replies.digests],
    ["near_copy_pairs", metrics.near_copy_pairs, 1],
    ["related_pairs", metrics.related_pairs, 1],
  ];
  return values.flatMap(([metric_id, numerator, denominator]) =>
    numerator === null ? [] : [{ metric_id, numerator, denominator }]);
}

export function assessTopicQuality(
  map: Pick<TopicMap, "metrics" | "topics" | "events">,
  targets: MeasureTargets,
): QualityMeasure[] {
  const replies = countReplies(map);
  const rate = (good: number, total: number) => total === 0 ? null : good / total;
  const values: Record<MeasureId, number | null> = {
    outlier_share: map.metrics.outlier_share,
    silhouette: map.metrics.silhouette,
    dbcv: map.metrics.dbcv,
    coherence_cv: map.metrics.coherence_cv,
    keyword_diversity: map.metrics.keyword_diversity,
    largest_topic_share: map.metrics.largest_topic_share,
    label_faithfulness: median(map.topics.flatMap(topic => topic.label_faithfulness === null ? [] : [topic.label_faithfulness])),
    label_parse_rate: rate(replies.usable, replies.replies),
    digest_pass_rate: rate(replies.passed, replies.digests),
    new_unassigned_share: map.metrics.new_unassigned_share,
  };
  return (Object.keys(values) as MeasureId[]).map(id => {
    const value = values[id];
    const at_least = targets[id]?.at_least ?? null;
    const at_most = targets[id]?.at_most ?? null;
    const missed = value !== null && ((at_least !== null && value < at_least) || (at_most !== null && value > at_most));
    return { id, value, at_least, at_most, status: value === null ? "unmeasured" : missed ? "watch" : "good" };
  });
}
