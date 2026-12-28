/** Which case tree do a run's map and join decisions make, for tonight's questions about the live tree? */
import { makeCaseGroup, mapEventOfGroup, type CaseEvent, type CaseGroup, type CaseTree } from "./declare-case-tree";
import type { Story, TopicMap } from "./declare-topic-contracts";
import type { TreeDecision, TreeRelation } from "./declare-tree-stage-contracts";
import { toCaseDecision } from "./describe-link-decisions";
import { listMapGroups, type Encode } from "./replay-tree-setting";

export async function viewRunTree(input: {
  map: Pick<TopicMap, "stories" | "story_groups" | "events">;
  decisions: readonly TreeDecision[];
  /** Story cluster pairs the run linked, whose ends outside the window are shown by the named story. */
  relations: readonly TreeRelation[];
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  encode: Encode;
  eventPrefix: string;
}): Promise<CaseTree> {
  const groups = new Map((await listMapGroups(input.map, input.encode, input.eventPrefix))
    .map(group => [group.group_id, group]));
  const decided = input.decisions.filter(decision => groups.has(decision.cluster_id));
  const outside = [
    ...decided.flatMap(decision => decision.candidate?.members ?? []),
    ...input.relations.flatMap(relation => relation.ends),
  ].filter(member => !groups.has(member.cluster_id));
  const published = new Map((await input.readDays([...new Set(outside.map(member => member.day))].sort()))
    .map(story => [story.story_id, story]));
  const members = new Map<string, CaseGroup>(outside.flatMap(member => {
    const story = published.get(member.story_id);
    return story === undefined ? [] : [[member.cluster_id, makeCaseGroup(member.cluster_id, [story])] as const];
  }));
  const events: CaseEvent[] = input.map.events.map(event => ({
    event_id: event.event_id,
    // Founder first, as far as the window still shows it.
    group_ids: event.group_ids.filter(id => groups.has(id))
      .sort((a, b) => groups.get(a)!.first_at - groups.get(b)!.first_at || a.localeCompare(b)),
    central_group_id: event.central_group_id,
  })).filter(event => event.group_ids.length > 0 && groups.has(event.central_group_id));
  const eventOfGroup = mapEventOfGroup(events);
  const decisions = decided.flatMap(decision => {
    const group = groups.get(decision.cluster_id)!;
    if (decision.candidate === null) return [toCaseDecision({ ...decision, candidate: null }, group.first_at)];
    const { members: named, ...weighed } = decision.candidate;
    // A question needs every member it names to still be published.
    if (!named.every(member => groups.has(member.cluster_id) || members.has(member.cluster_id))) return [];
    // The map places its own groups; a placement run's decision may name an event a later run moved them from.
    for (const member of named) {
      if (!eventOfGroup.has(member.cluster_id)) eventOfGroup.set(member.cluster_id, weighed.event_id);
    }
    const member_ids = named.map(member => member.cluster_id);
    return [toCaseDecision({ ...decision, candidate: { ...weighed, member_ids } }, group.first_at)];
  });
  return { groups, members, events, eventOfGroup, decisions };
}
