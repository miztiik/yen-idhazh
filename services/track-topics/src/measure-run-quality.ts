/** Which topic-metrics rows does one scored map earn, its story clusters and labelled replay included? */
import type { TopicMetricsRow } from "@idhazh/common-contracts";
import type { TopicMetricsRegistry } from "@idhazh/common-contracts/config-files/topic-metrics";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { buildMetricRows, type MetricValue } from "./build-metric-rows";
import type { QualitySettings } from "./declare-quality-settings";
import {
  LinkStorySetsRequestSchema, TRACK_TOPICS_VERSION,
  type LinkStorySetsRequest, type LinkStorySetsResponse, type PreviousTopicMap, type Story, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeRevision } from "./declare-tree-stage-contracts";
import type { ViewFacts } from "./declare-view-facts";
import { digestTreeSetting } from "./digest-tree-setting";
import { measureIdRetention } from "./measure-id-retention";
import { listLifecycleValues } from "./measure-lifecycle";
import { listSecondTopicValues } from "./measure-second-topics";
import { listTopicValues } from "./measure-topic-quality";
import { listRevisionValues } from "./measure-tree-revisions";
import {
  listEventThreads, listThreadLinks, measureClusterSizes, measureTreeShape, measureWeakestLinks,
} from "./measure-tree-shape";
import { readLabelledPairs } from "./read-labelled-pairs";
import { readLiveStoryClusters } from "./read-story-clusters";
import { listLabelledValues, scoreLabelledPairs } from "./score-labelled-pairs";

type LinkSets = (request: LinkStorySetsRequest) => Promise<LinkStorySetsResponse>;

export async function measureRunQuality(input: {
  root: string;
  map: TopicMap;
  previous: PreviousTopicMap | null;
  /** The merges and splits the build applied; null when no build of this run folder ran them. */
  revisions: readonly TreeRevision[] | null;
  settings: TrackTopicsSettings;
  quality: QualitySettings;
  registry: TopicMetricsRegistry;
  date: string;
  runId: string;
  linkSets: LinkSets;
  /** The hot tree's events and state counts; null for a run whose tree was not read, such as a saved map scored again. */
  tree: Pick<ViewFacts, "events" | "lifecycle"> | null;
  signal: AbortSignal;
}): Promise<TopicMetricsRow[]> {
  const { root, map, previous, settings, signal } = input;
  const measureOrSkip = async (what: string, measure: () => Promise<MetricValue[]>) => {
    try {
      return await measure();
    } catch (error) {
      signal.throwIfAborted();
      // Only the error's code or name: a message could quote a story or a labelled headline.
      const why = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : "unknown");
      writeLogLine(`::warning title=Topic metrics::${what} was not measured (${why})`);
      return [];
    }
  };
  const values = [
    ...listTopicValues(map),
    ...measureTreeShape(map, settings.events.join_window_hours),
    ...(previous === null ? [] : measureIdRetention(previous, map, settings.cadence.match_min_shared)),
    ...(input.tree === null ? []
      : [...listLifecycleValues(input.tree.lifecycle), ...listSecondTopicValues(input.tree.events)]),
    ...(input.revisions === null ? [] : listRevisionValues(input.revisions)),
    ...await measureOrSkip("the weakest link", () => measureThreads(listEventThreads(map), input.linkSets)),
    ...await measureOrSkip("story cluster size", async () => {
      const clusters = await readLiveStoryClusters(root, map.window);
      return clusters === null ? [] : measureClusterSizes(clusters);
    }),
    ...await measureOrSkip("the labelled replay", () => replayLabelledPairs(input)),
  ];
  return buildMetricRows({
    registry: input.registry, values, date: input.date, runId: `${input.date}-${input.runId}`, population: "live",
    settingDigest: digestTreeSetting(map.recipe, settings), judgeFingerprint: null,
  });
}

async function measureThreads(threads: Story[][], linkSets: LinkSets): Promise<MetricValue[]> {
  if (threads.length === 0) return [];
  const linked = await linkSets(LinkStorySetsRequestSchema.parse({
    version: TRACK_TOPICS_VERSION, sets: threads, compare: listThreadLinks(threads),
  }));
  return [measureWeakestLinks(threads, linked.similarity)];
}

async function replayLabelledPairs(
  input: { root: string; settings: TrackTopicsSettings; quality: QualitySettings; linkSets: LinkSets },
): Promise<MetricValue[]> {
  const { labelled_pairs: files } = input.quality;
  if (files === null) return [];
  const { sets, pairs } = await readLabelledPairs(input.root, files);
  if (pairs.length === 0) return [];
  const linked = await input.linkSets(LinkStorySetsRequestSchema.parse({
    version: TRACK_TOPICS_VERSION, sets, compare: pairs.map(pair => [pair.a, pair.b]),
  }));
  return listLabelledValues(scoreLabelledPairs({
    pairs, events: linked.events, similarity: linked.similarity,
    nearCopySimilarity: input.settings.quality.near_copy_similarity,
  }));
}
