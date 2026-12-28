/** How close is each model topic name to its topic, and where do the measures stand after naming? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { cosine } from "./compare-vectors";
import type { TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { StoryEncoder } from "./encode-story-texts";
import { assessTopicQuality, type MeasureTargets } from "./measure-topic-quality";
import { recordStage } from "./record-stage-time";

export async function scoreTopicMap(input: {
  map: TopicMap;
  settings: TrackTopicsSettings;
  targets: MeasureTargets;
  encoder: StoryEncoder;
  operation: OperationMetadata;
  signal: AbortSignal;
}): Promise<TopicMap> {
  const { map, settings, encoder } = input;
  const started = performance.now();
  // Centres mean nothing to another encoder's vectors.
  if (map.recipe.preset_sha256 !== encoder.identity.preset_sha256) throw new Error("The topics were built by another encoder");
  const named = map.topics.filter(topic => topic.label_reason === null);
  const vectors = named.length === 0 ? [] : await encoder.encode(
    named.map(topic => `${settings.encoder.topic_prefix}${topic.label}. ${topic.summary ?? ""}`), input.operation, input.signal);
  const faithfulness = new Map(named.map((topic, index) => {
    const vector = vectors[index];
    return [topic.topic_id, vector ? Math.max(-1, Math.min(1, cosine(vector, topic.centroid))) : null];
  }));
  const topics = map.topics.map(topic => ({ ...topic, label_faithfulness: faithfulness.get(topic.topic_id) ?? null }));
  return {
    ...map,
    topics,
    quality: assessTopicQuality({ ...map, topics }, input.targets),
    stages: recordStage(map.stages, { stage: "score", items: named.length, duration_ms: Math.round(performance.now() - started) }),
  };
}
