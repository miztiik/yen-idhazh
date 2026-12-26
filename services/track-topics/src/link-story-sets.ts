/** Which events does the event linker form inside each given story set, and how alike is each named pair? */
import type { OperationMetadata } from "@idhazh/common-contracts";
import { documentText, requireVectors, toLinkableGroup } from "./build-topic-map";
import { cosine } from "./compare-vectors";
import { LinkStorySetsResponseSchema, TRACK_TOPICS_VERSION, type LinkStorySetsRequest } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { StoryEncoder } from "./encode-story-texts";
import { linkStoryEvents } from "./link-story-events";

export async function linkStorySets(input: {
  request: LinkStorySetsRequest;
  settings: TrackTopicsSettings;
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
  const events = request.sets.flatMap(set => linkStoryEvents(
    set.map(story => toLinkableGroup(story.story_id, [story], story, eventVectors[indexOf(story.story_id)]!)), settings.events,
  ).map(event => event.group_ids));
  const similarity = request.compare.map(([left, right]) =>
    Math.max(-1, Math.min(1, cosine(topicVectors[indexOf(left)]!, topicVectors[indexOf(right)]!))));
  return LinkStorySetsResponseSchema.parse({ version: TRACK_TOPICS_VERSION, events, similarity });
}
