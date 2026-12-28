/** What does one topic of a map hand its namer, beside its nearest topics and the names already held? */
import { holdsName } from "./check-topic-name";
import { cosine } from "./compare-vectors";
import {
  SuggestTopicNamesRequestSchema, TRACK_TOPICS_VERSION, type SuggestTopicNamesRequest, type Topic, type TopicMap,
} from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicCluster } from "./list-topic-clusters";

export function requestTopicName(input: {
  topic: Topic;
  topics: TopicMap["topics"];
  clusters: ReadonlyMap<number, readonly TopicCluster[]>;
  settings: TrackTopicsSettings["labels"];
}): SuggestTopicNamesRequest {
  const { topic, topics, clusters, settings } = input;
  const own = clusters.get(topic.topic_id) ?? [];
  const keyOf = new Map(own.flatMap(cluster => cluster.stories.map(story => [story.story_id, cluster.key] as const)));
  const sentences = topic.topic_sentences.flatMap(row => {
    const key = keyOf.get(row.story_id);
    return key === undefined ? [] : [{ key, sentence: row.sentence.slice(0, settings.sentence_chars) }];
  }).slice(0, settings.sentences);
  const nearest = topics.filter(other => other !== topic)
    .map(other => ({ other, similarity: cosine(topic.centroid, other.centroid) }))
    .sort((a, b) => b.similarity - a.similarity).slice(0, settings.neighbours).map(row => row.other);
  return SuggestTopicNamesRequestSchema.parse({
    version: TRACK_TOPICS_VERSION,
    keywords: topic.keywords.slice(0, settings.keywords).map(keyword => keyword.term.slice(0, 200)),
    sentences,
    clusters: own.map(({ key, stories }) => ({
      key, stories: stories.map(({ title, summary, source_name }) => ({ title, summary, source_name })),
    })),
    neighbours: nearest.map(other => ({
      name: holdsName(other) ? other.label : null,
      headlines: (clusters.get(other.topic_id) ?? []).map(({ key, stories }) => (
        { key, title: stories[0]!.title, source_name: stories[0]!.source_name })),
    })),
    taken: topics.filter(other => other !== topic && holdsName(other)).map(other => other.label),
  });
}
