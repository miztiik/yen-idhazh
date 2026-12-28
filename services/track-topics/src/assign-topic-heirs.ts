/** Which saved topic does each newly fitted group of events continue, and which ID does a new topic get? */
import { assignHeirIds } from "@idhazh/assign-heir-ids";
import { idOfNewTopic } from "./allocate-tree-ids";

export type TopicHeirs = {
  /** The topic ID of each group, in order: inherited or new. */
  ids: string[];
  /** Saved topic ID -> the topic that now holds most of its events. */
  merged: Map<string, string>;
  /** Saved topics no group shares an event with. */
  faded: string[];
};

export function assignTopicHeirs(input: {
  saved: readonly { id: string; event_ids: readonly string[] }[];
  /** The event IDs of each fitted group; no event is in two. */
  groups: readonly (readonly string[])[];
  firstSeenOf: (eventId: string) => number;
  baseSnapshotId: string | null;
}): TopicHeirs {
  const { groups, firstSeenOf } = input;
  const groupOf = new Map(groups.flatMap((events, index) => events.map(id => [id, index] as const)));
  const byText = (a: string, b: string) => a.localeCompare(b);
  const allocation = assignHeirIds({
    earlier: input.saved.map(topic => [topic.id, topic.event_ids] as const),
    groupOf: id => groupOf.get(id), firstSeenOf, compareIds: byText,
  });
  const ids = groups.map((events, index) => {
    const founder = [...events].sort((a, b) => firstSeenOf(a) - firstSeenOf(b) || byText(a, b))[0]!;
    return allocation.assigned.get(index) ?? idOfNewTopic(founder, input.baseSnapshotId);
  });
  const passed = input.saved.map(topic => topic.id).filter(id => !allocation.heirs.has(id)).sort(byText);
  return {
    ids,
    merged: new Map(passed.filter(id => allocation.strongestClaim.has(id))
      .map(id => [id, ids[allocation.strongestClaim.get(id)!]!])),
    faded: passed.filter(id => !allocation.strongestClaim.has(id)),
  };
}
