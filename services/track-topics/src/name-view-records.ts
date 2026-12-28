/** What is each topic, event and story cluster called in the console view? */
import type { TopicTreeView } from "@idhazh/common-contracts/schemas/topic-tree-view";
import { holdsName } from "./check-topic-name";
import type { TopicMap } from "./declare-topic-contracts";
import type { ViewFacts } from "./declare-view-facts";

export const NAME_CHARS = 200;

/** What the view reads of a run's topic map. */
export type ViewMap = Pick<TopicMap, "topics" | "events" | "stories" | "story_groups">;

/** Cut at a word where one ends in the second half of the room. */
export function clipText(text: string, chars: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= chars) return clean;
  const cut = clean.slice(0, chars - 3);
  const word = cut.lastIndexOf(" ");
  return `${(word > chars / 2 ? cut.slice(0, word) : cut).trimEnd()}...`;
}

export type ViewNames = {
  topic: (id: string) => string;
  /** Whether the topic is still there and has a name of its own, not only a keyword title. */
  ownName: (id: string) => boolean;
  event: (id: string) => string;
  cluster: (id: string) => string;
};

/** What an event is called when no view listed it and nothing names what it held. */
export const UNNAMED_EVENT = "An earlier event";

/** A merged event's earliest story cluster, which its heir now holds, names one no view listed. */
function namesOfMergedEvents(facts: ViewFacts, clusters: ReadonlyMap<string, string>): [string, string][] {
  const began = new Map<string, string>();
  for (const story of facts.stories) {
    const held = began.get(story.cluster_id);
    if (held === undefined || story.published_at < held) began.set(story.cluster_id, story.published_at);
  }
  return facts.changes.flatMap(change => {
    if (change.op !== "merge" || change.level !== "event") return [];
    const moved = change.evidence.story_cluster_ids;
    const first = (Array.isArray(moved) ? moved : [])
      .filter((id): id is string => typeof id === "string" && clusters.has(id) && began.has(id))
      .sort((a, b) => began.get(a)!.localeCompare(began.get(b)!))[0];
    return first === undefined ? [] : change.from_ids.map(id => [id, clusters.get(first)!] as [string, string]);
  });
}

/** A digest's headline names an event before the tree takes it up, and a retired node keeps the name the view gave it. */
export function nameViewRecords(facts: ViewFacts, map: ViewMap, previous: TopicTreeView | null): ViewNames {
  const topics = new Map([
    ...(previous?.topics.flatMap(row => row.topic_id === null ? [] : [[row.topic_id, row.name] as const]) ?? []),
    ...facts.topics.flatMap(row => row.name ? [[row.topic_id, row.name] as const] : []),
    ...map.topics.map(row => [row.topic_key, row.label] as const),
  ]);
  // As above, the map's name is the newer one; a topic only the previous view lists is gone.
  const ownNames = new Map([
    ...facts.topics.map(row => [row.topic_id, row.named] as const),
    ...map.topics.map(row => [row.topic_key, holdsName(row)] as const),
  ]);
  const titles = new Map(map.stories.map(story => [story.story_id, story.title]));
  const clusters = new Map([
    ...(previous?.events.flatMap(row => row.clusters.map(cluster => [cluster.cluster_id, cluster.name] as const)) ?? []),
    ...facts.stories.flatMap(story => {
      const title = titles.get(story.story_id);
      return title === undefined ? [] : [[story.cluster_id, title] as const];
    }),
    ...facts.clusters.flatMap(row => row.name ? [[row.cluster_id, row.name] as const] : []),
  ]);
  const events = new Map([
    ...namesOfMergedEvents(facts, clusters),
    ...(previous?.events.map(row => [row.event_id, row.name] as const) ?? []),
    ...facts.events.flatMap(row => row.name ? [[row.event_id, row.name] as const] : []),
    ...map.events.flatMap(row => row.digest && !row.digest.fallback && row.digest.headline.trim()
      ? [[row.event_id, row.digest.headline] as const] : []),
  ]);
  const named = (from: ReadonlyMap<string, string>, fallback: string) => (id: string) =>
    clipText(from.get(id) ?? "", NAME_CHARS) || fallback;
  return {
    topic: named(topics, "An unnamed topic"),
    ownName: id => ownNames.get(id) === true,
    event: named(events, UNNAMED_EVENT),
    cluster: named(clusters, "A story cluster"),
  };
}
