/** Which pilled stories of the committed hot list can test that each one belongs under the name it wears? */
import type { HotEntry, HotStories } from "@idhazh/common-contracts";
import type { Story, TopicMap } from "./declare-topic-contracts";
import { listTopicClusters, readStoryCluster, type TopicCluster } from "./list-topic-clusters";
import type { CaseStratum, CaseSubject, CaseUnit } from "./list-tree-candidates";

const CONTEXT_REPORTS = 3;
const headlineOf = (story: Story) => story.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * For each pilled story the map still holds, that story beside up to three other reports of its hot topic or event:
 * other story clusters' central reports first, then its own cluster's. A story with no other report is not asked.
 */
export function listPillStrata(
  list: HotStories | null, map: Pick<TopicMap, "topics" | "story_groups" | "stories" | "events">,
): CaseStratum[] {
  if (list === null) return [];
  const clustersOf = listTopicClusters(map);
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  // Every story cluster, those no topic holds included: a hot event need not sit in one.
  const clusters = new Map(map.story_groups.map(group => [group.group_id, readStoryCluster(group, stories)]));
  const groupOfStory = new Map(map.story_groups.flatMap(group => group.story_ids.map(id => [id, group.group_id] as const)));
  const eventOfGroup = new Map(map.events.flatMap(event => event.group_ids.map(id => [id, event.event_id] as const)));
  const entries = new Map(list.entries.map(entry => [entry.entry_id, entry]));

  const clustersUnder = (entry: HotEntry): TopicCluster[] => {
    if (entry.kind === "topic") {
      const topic = map.topics.find(held => held.topic_key === entry.entry_id);
      return topic === undefined ? [] : clustersOf.get(topic.topic_id)!;
    }
    const event = map.events.find(held => held.event_id === entry.entry_id);
    return (event?.group_ids ?? []).flatMap(id => clusters.get(id) ?? [])
      .sort((a, b) => Number(b.group_id === event!.central_group_id) - Number(a.group_id === event!.central_group_id));
  };

  const units = list.stories.flatMap((pilled): CaseUnit[] => {
    const story = stories.get(pilled.item_id);
    const groupId = groupOfStory.get(pilled.item_id);
    const entry = entries.get(pilled.entry_id);
    if (story === undefined || groupId === undefined || entry === undefined) return [];
    const subject = (report: Story, role: CaseSubject["role"], cluster: string): CaseSubject =>
      ({ story: report, role, story_cluster_id: cluster, event_id: eventOfGroup.get(cluster) ?? null });
    return [{
      key: pilled.item_id,
      build: () => {
        const others = clustersUnder(entry).filter(cluster => cluster.group_id !== groupId)
          .map(cluster => subject(cluster.stories[0]!, "member", cluster.group_id));
        const own = (clusters.get(groupId)?.stories ?? []).map(report => subject(report, "member", groupId));
        const seen = new Set([headlineOf(story)]);
        const context = [...others, ...own].filter(({ story: report }) => {
          const headline = headlineOf(report);
          if (seen.has(headline)) return false;
          seen.add(headline);
          return true;
        }).slice(0, CONTEXT_REPORTS);
        return context.length === 0 ? [] : [{
          task: "pill_check", topic_name: entry.name, features: [], day_gap: 0,
          subjects: [subject(story, "new_report", groupId), ...context],
        }];
      },
    }];
  });
  return units.length === 0 ? [] : [{ pool: "pill", name: "pill", size: 1, units }];
}
