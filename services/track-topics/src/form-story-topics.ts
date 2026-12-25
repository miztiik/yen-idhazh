/** What topics does a fresh fit give these story groups, and which saved topics do they continue? */
import { assignThreshold } from "./assign-story-topics";
import { cleanLine } from "./clean-model-line";
import { cosine, meanVector } from "./compare-vectors";
import type { PreviousTopicMap, Story, StoryGroup, Topic, TopicSentence } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { countTopicStories, type GroupedStories, type PlacedTopics } from "./describe-topic-members";
import type { TopicFit } from "./fit-story-topics";
import { distinctKeywords, keywordTitle } from "./label-story-topic";
import { matchTopics, newTopicKey } from "./match-topic-keys";
import { splitSentences } from "./split-sentences";

/** LimTopic's topic sentence: the sentence that opens one representative story. */
function topicSentence(story: Story, chars: number): TopicSentence {
  const lead = splitSentences(cleanLine(story.summary))[0] ?? cleanLine(story.title);
  return { story_id: story.story_id, sentence: lead.slice(0, chars) };
}

export function formStoryTopics(input: {
  grouped: GroupedStories;
  fit: TopicFit;
  settings: TrackTopicsSettings;
  previous: PreviousTopicMap | null;
  day: string;
}): PlacedTopics {
  const { grouped, fit, settings, previous } = input;
  const groups: StoryGroup[] = grouped.members.map((group, index) => ({
    group_id: group[0]!.story_id,
    story_ids: group.map(story => story.story_id),
    central_story_id: group[0]!.story_id,
    topic_id: fit.topics[index]!,
    probability: fit.probabilities[index]!,
  }));

  const topicIds = [...new Set(fit.topics.filter(topic => topic >= 0))].sort((a, b) => a - b);
  const rowsOf = topicIds.map(topicId => groups.map((group, index) => ({ group, index }))
    .filter(row => row.group.topic_id === topicId));
  const saved = previous?.topics ?? [];
  const savedStories = saved.map(topic => previous!.story_groups
    .filter(group => group.topic_id === topic.topic_id).flatMap(group => group.story_ids));
  const held = new Set(previous?.story_groups.flatMap(group => group.story_ids) ?? []);
  const shared = new Set(groups.flatMap(group => group.story_ids).filter(id => held.has(id)));
  const matches = matchTopics(
    rowsOf.map(rows => rows.flatMap(row => row.group.story_ids)), savedStories, shared, settings.cadence);

  const publishers = [...new Set([...grouped.byId.values()].map(story => story.source_name))];
  const topicVectors: number[][][] = [];
  const topics: Topic[] = topicIds.map((topicId, at) => {
    const rows = rowsOf[at]!;
    const vectors = rows.map(row => grouped.vectors[row.index]!);
    topicVectors.push(vectors);
    const centroid = meanVector(vectors);
    const keywords = distinctKeywords(
      (fit.keywords[String(topicId)] ?? []).map(([term, score]) => ({ term, score })), publishers);
    const match = matches[at] ?? null;
    const before = match === null ? null : saved[match.saved]!;
    const named = before !== null && before.label_reason === null
      && match!.overlap >= settings.cadence.label_reuse_overlap ? before : null;
    return {
      topic_id: topicId,
      topic_key: before?.topic_key ?? newTopicKey(rows.flatMap(row => row.group.story_ids)),
      first_seen: before?.first_seen ?? input.day,
      label: named?.label ?? keywordTitle(keywords.map(keyword => keyword.term)),
      summary: named?.summary ?? null,
      label_reason: named === null ? "not_labelled" as const : null,
      label_faithfulness: null,
      keywords,
      topic_sentences: (fit.representatives[String(topicId)] ?? [])
        .map(index => topicSentence(grouped.representatives[index]!, settings.labels.sentence_chars)),
      ...countTopicStories(rows.map(row => ({ group: row.group, vector: grouped.vectors[row.index]! })), grouped),
      centroid,
      assign_threshold: assignThreshold(
        vectors.map(vector => cosine(vector, centroid)), settings.topics.assign_percentile, settings.topics.assign_floor),
    };
  });
  return { groups, topics, topicVectors };
}
