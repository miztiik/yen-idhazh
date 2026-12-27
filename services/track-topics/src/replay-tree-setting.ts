/** What events, and what join decisions, does one event setting make of one window's stories? */
import { createHash } from "node:crypto";
import { documentText, storyTime, toLinkableGroup } from "./build-topic-map";
import { cosine, orderByCentrality } from "./compare-vectors";
import type { Story, TopicMap } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { groupStoryReports } from "./group-story-reports";
import { linkStoryEvents, type JoinDecision, type LinkableGroup } from "./link-story-events";

/** Vectors for texts that already carry their encoder prefix; null for a text the encoder skipped. */
export type Encode = (texts: readonly string[]) => Promise<(number[] | null)[]>;
export type TreeGroup = LinkableGroup & { central: Story; stories: Story[] };
export type ReplayedEvent = { event_id: string; group_ids: string[]; central_group_id: string };
export type ReplayedTree = {
  groups: ReadonlyMap<string, TreeGroup>;
  events: ReplayedEvent[];
  eventOfGroup: ReadonlyMap<string, string>;
  decisions: JoinDecision[];
};

/** The key the judge ledgers know a story by. */
export const storyKey = (story: Pick<Story, "url">) => createHash("sha256").update(story.url).digest("hex");

async function linkableGroups(
  members: readonly { group_id: string; central: Story; stories: Story[] }[], encode: Encode, eventPrefix: string,
): Promise<TreeGroup[]> {
  const vectors = await encode(members.map(group => eventPrefix + documentText(group.central)));
  return members.flatMap((group, index) => {
    const vector = vectors[index];
    return vector ? [{
      ...toLinkableGroup(group.group_id, group.stories, group.central, vector),
      central: group.central, stories: group.stories,
    }] : [];
  });
}

/** A saved map's story clusters as the linker reads them. */
export async function listMapGroups(map: Pick<TopicMap, "stories" | "story_groups">, encode: Encode, eventPrefix: string) {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  return linkableGroups(map.story_groups.map(group => ({
    group_id: group.group_id,
    central: stories.get(group.central_story_id)!,
    stories: group.story_ids.map(id => stories.get(id)!),
  })), encode, eventPrefix);
}

/** The story clusters of published stories, formed and ordered as a topic run forms them. */
export async function listStoryGroups(
  stories: readonly Story[], encode: Encode, prefixes: { topic: string; event: string },
) {
  const groups = groupStoryReports(stories);
  const many = groups.filter(group => group.length > 1).flat();
  const vectors = await encode(many.map(story => prefixes.topic + documentText(story)));
  const vectorOf = new Map(many.map((story, index) => [story.story_id, vectors[index] ?? null]));
  return linkableGroups(groups.flatMap(group => {
    // A report the encoder skipped is left out, as a topic run leaves it out.
    const kept = group.length === 1 ? group : group.filter(story => vectorOf.get(story.story_id));
    if (kept.length === 0) return [];
    const ordered = orderByCentrality(kept, story => vectorOf.get(story.story_id) ?? null);
    const first = Math.min(...kept.map(storyTime));
    return [{ group_id: `${new Date(first).toISOString().slice(0, 10)}-${storyKey(ordered[0]!)}`,
      central: ordered[0]!, stories: ordered }];
  }), encode, prefixes.event);
}

export function replayTreeSetting(groups: readonly TreeGroup[], policy: TrackTopicsSettings["events"]): ReplayedTree {
  const decisions: JoinDecision[] = [];
  const events = linkStoryEvents(groups, policy, decision => decisions.push(decision))
    .map(event => ({ ...event, event_id: `event-${event.central_group_id}` }));
  return {
    groups: new Map(groups.map(group => [group.group_id, group])),
    events,
    eventOfGroup: new Map(events.flatMap(event => event.group_ids.map(id => [id, event.event_id] as const))),
    decisions,
  };
}

/** Each multi-cluster event's weakest consecutive link: the similarity of neighbouring clusters' central reports. */
export async function listWeakestLinks(tree: ReplayedTree, encode: Encode, topicPrefix: string): Promise<number[]> {
  const threads = tree.events.filter(event => event.group_ids.length > 1).map(event => event.group_ids
    .map(id => tree.groups.get(id)!)
    .sort((a, b) => a.first_at - b.first_at || a.group_id.localeCompare(b.group_id))
    .map(group => group.central));
  const vectors = await encode(threads.flat().map(story => topicPrefix + documentText(story)));
  let at = 0;
  return threads.flatMap(thread => {
    const own = vectors.slice(at, at += thread.length).filter(vector => vector !== null);
    return own.length < 2 ? [] : [Math.min(...own.slice(1).map((vector, index) => cosine(own[index]!, vector)))];
  });
}
