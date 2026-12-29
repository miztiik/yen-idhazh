/** What events, and what join decisions, does one event setting make of one window's story clusters? */
import { createHash } from "node:crypto";
import { cosine, orderByCentrality } from "./compare-vectors";
import {
  makeTreeGroup, mapEventOfGroup, type CaseEvent, type CaseTree, type TreeGroup,
} from "./declare-case-tree";
import type { Story, TopicMap } from "./declare-topic-contracts";
import type { AppliedSettings } from "./decide-tree-trial";
import { weighDecision, toCaseDecision } from "./describe-link-decisions";
import { groupStoryReports } from "./group-story-reports";
import type { NameFacts } from "./list-story-names";
import { replayEventLinking, type ReplayVectors } from "./replay-event-linking";
import { documentText, storyTime } from "./read-story-document";

/** Vectors for texts that already carry their encoder prefix; null for a text the encoder skipped. */
export type Encode = (texts: readonly string[]) => Promise<(number[] | null)[]>;
export type FrozenGroups = {
  groups: TreeGroup[];
  vectorsOf: (storyId: string) => ReplayVectors;
  factsOf?: ((storyId: string) => NameFacts | undefined) | undefined;
};
export type ReplayedTree = CaseTree & {
  /** Event ID -> the stories that count towards its vectors. */
  contributing: ReadonlyMap<string, string[]>;
};

/** The key the judge ledgers know a story by. */
export const storyKey = (story: Pick<Story, "url">) => createHash("sha256").update(story.url).digest("hex");

/** A saved map's story clusters as the linker reads them. */
export async function listMapGroups(
  map: Pick<TopicMap, "stories" | "story_groups">, encode: Encode, eventPrefix: string,
): Promise<TreeGroup[]> {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const members = map.story_groups.map(group => {
    const central = stories.get(group.central_story_id)!;
    const rest = group.story_ids.filter(id => id !== group.central_story_id).map(id => stories.get(id)!);
    return { group_id: group.group_id, stories: [central, ...rest] };
  });
  const vectors = await encode(members.map(group => eventPrefix + documentText(group.stories[0]!)));
  return members.flatMap((group, index) => {
    const vector = vectors[index];
    return vector ? [makeTreeGroup(group.group_id, group.stories, vector)] : [];
  });
}

/** The story clusters of published stories, as their published days linked them, with each story's vectors. */
export async function listStoryGroups(
  stories: readonly Story[], encode: Encode, prefixes: { topic: string; event: string },
): Promise<FrozenGroups> {
  const meanings = await encode(stories.map(story => prefixes.event + documentText(story)));
  const topics = await encode(stories.map(story => prefixes.topic + documentText(story)));
  const vectors = new Map(stories.flatMap((story, index) => {
    const [meaning, topic] = [meanings[index], topics[index]];
    return meaning && topic ? [[story.story_id, { meaning, topic }] as const] : [];
  }));
  const vectorsOf = (storyId: string) => vectors.get(storyId)!;
  const groups = groupStoryReports(stories.filter(story => vectors.has(story.story_id))).map(group => {
    const ordered = orderByCentrality(group, story => vectorsOf(story.story_id).meaning);
    const first = Math.min(...group.map(storyTime));
    const id = `${new Date(first).toISOString().slice(0, 10)}-${storyKey(ordered[0]!)}`;
    return makeTreeGroup(id, ordered, vectorsOf(ordered[0]!.story_id).meaning);
  });
  return { groups, vectorsOf };
}

export async function replayTreeSetting(
  frozen: FrozenGroups,
  settings: Pick<AppliedSettings, "events" | "tree" | "topics" | "scorer" | "fact_names">,
  /** The settings in force, when the replayed ones are a trial's: a measured pair records their fixed rule. */
  inForce?: Pick<AppliedSettings, "events" | "tree">,
): Promise<ReplayedTree> {
  const groups = new Map(frozen.groups.map(group => [group.group_id, group]));
  const linked = await replayEventLinking({
    clusters: frozen.groups.map(group => ({ id: group.group_id, stories: group.stories })),
    vectorsOf: frozen.vectorsOf, factsOf: frozen.factsOf, settings, ...inForce === undefined ? {} : { inForce },
  });
  const events: CaseEvent[] = linked.events.map(event => ({
    event_id: event.event_id,
    group_ids: event.cluster_ids,
    central_group_id: orderByCentrality(event.cluster_ids, id => groups.get(id)!.vector)[0]!,
  }));
  return {
    groups,
    members: new Map(),
    events,
    eventOfGroup: mapEventOfGroup(events),
    decisions: linked.decisions.map(decision =>
      toCaseDecision(weighDecision(decision), groups.get(decision.cluster_id)!.first_at)),
    contributing: new Map(linked.events.map(event => [event.event_id, event.contributing])),
  };
}

/** Each multi-cluster event's weakest consecutive link: the similarity of neighbouring clusters' central reports. */
export async function listWeakestLinks(tree: CaseTree, encode: Encode, topicPrefix: string): Promise<number[]> {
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
