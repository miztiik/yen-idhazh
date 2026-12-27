/** Which events does the event linker form inside each given story set, and how alike is each named pair? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { cosine } from "./compare-vectors";
import { LinkStorySetsResponseSchema, TRACK_TOPICS_VERSION, type LinkStorySetsRequest } from "./declare-topic-contracts";
import type { AppliedSettings } from "./decide-tree-trial";
import type { StoryEncoder } from "./encode-story-texts";
import { documentText } from "./read-story-document";
import { replayEventLinking } from "./replay-event-linking";
import { requireVectors } from "./require-vectors";

export async function linkStorySets(input: {
  request: LinkStorySetsRequest;
  settings: AppliedSettings;
  encoder: StoryEncoder;
  operation: OperationMetadata;
  signal: AbortSignal;
}) {
  const { request, settings, encoder, operation, signal } = input;
  const stories = request.sets.flat();
  const position = new Map(stories.map((story, index) => [story.story_id, index]));
  if (position.size !== stories.length) throw new Error("A story id appears twice");
  const indexOf = (storyId: string) => {
    const index = position.get(storyId);
    if (index === undefined) throw new Error("A compared story is not in any set");
    return index;
  };
  const embed = (prefix: string) => requireVectors(encoder, stories.map(story => prefix + documentText(story)), operation, signal);
  const eventVectors = await embed(settings.encoder.event_prefix);
  const topicVectors = await embed(settings.encoder.topic_prefix);
  const events: string[][] = [];
  // Each set is linked on its own, every story standing as its own story cluster, with every set's words weighed.
  for (const set of request.sets) {
    const linked = await replayEventLinking({
      clusters: set.map(story => ({ id: story.story_id, stories: [story] })), settings, corpus: stories,
      vectorsOf: id => ({ meaning: eventVectors[indexOf(id)]!, topic: topicVectors[indexOf(id)]! }),
    });
    events.push(...linked.events.map(event => event.story_ids));
  }
  const similarity = request.compare.map(([left, right]) =>
    Math.max(-1, Math.min(1, cosine(topicVectors[indexOf(left)]!, topicVectors[indexOf(right)]!))));
  return LinkStorySetsResponseSchema.parse({ version: TRACK_TOPICS_VERSION, events, similarity });
}
