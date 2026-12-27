/** What did the linker weigh when each new story cluster joined an event or started one, and which pairs did it link? */
import type { CaseDecision } from "./declare-case-tree";
import type { TreeDecision, TreeRelation } from "./declare-tree-stage-contracts";
import { byObservation, type TopicTree } from "./declare-topic-tree";
import type { LinkDecision } from "./link-cluster-events";
import type { Relation } from "./link-story-clusters";

const NEWEST_CLUSTERS = 3;
const HOUR_MS = 3_600_000;

export type WeighedDecision = {
  cluster_id: string;
  joined: boolean;
  candidate: null | Omit<NonNullable<TreeDecision["candidate"]>, "members"> & { member_ids: string[] };
};

export function weighDecision({ cluster_id, joined, shown, candidates }: LinkDecision): WeighedDecision {
  if (shown === null) return { cluster_id, joined, candidate: null };
  const { score, founder_cluster_id, cluster_ids, last_report_at, features } = shown;
  const others = candidates.filter(other => other.event_id !== score.event_id);
  return { cluster_id, joined, candidate: {
    event_id: score.event_id,
    founder_cluster_id,
    member_ids: [founder_cluster_id, ...cluster_ids.filter(id => id !== founder_cluster_id)],
    clusters: cluster_ids.length,
    similarity: score.similarity,
    founder_similarity: score.founder_similarity,
    recent_passed: score.recent_passed,
    recent_members: score.recent_members,
    shared_names: score.shared_names,
    last_report_at,
    rank: 1 + others.filter(other => other.similarity > score.similarity).length,
    margin: score.similarity - Math.max(0, ...others.map(other => other.similarity)),
    features,
  } };
}

/** The join as the judge's questions and the trials read it; `firstAt` is when the new cluster first reported. */
export function toCaseDecision({ cluster_id, joined, candidate }: WeighedDecision, firstAt: number): CaseDecision {
  if (candidate === null) return { group_id: cluster_id, joined, candidate };
  const { event_id: _event, founder_cluster_id, last_report_at, ...weighed } = candidate;
  const publication_gap_hours = (firstAt - Date.parse(last_report_at)) / HOUR_MS;
  return { group_id: cluster_id, joined, candidate: { ...weighed, founder_id: founder_cluster_id, publication_gap_hours } };
}

/** Which story shows a member cluster: the event's founder for its founding cluster, else its latest report. */
function shownStory(tree: TopicTree, clusterId: string, founderStoryId: string) {
  const stories = [...tree.clusters.get(clusterId)!.story_ids].map(id => tree.stories.get(id)!).sort(byObservation);
  return stories.find(story => story.id === founderStoryId)
    ?? stories.reduce((latest, story) => story.published_at > latest.published_at ? story : latest);
}

/** Each newly linked pair with one story of each cluster to show the judge. */
export function describeNewRelations(tree: TopicTree, linked: readonly Relation[]): TreeRelation[] {
  return linked.map(({ kind, source_id, target_id, weight }) => ({
    kind, weight,
    ends: [source_id, target_id].map(id => {
      const story = shownStory(tree, id, tree.events.get(tree.clusters.get(id)!.event_id)!.founder_story_id);
      return { cluster_id: id, story_id: story.id, day: story.day };
    }),
  }));
}

/** Read after linking, when the tree holds every cluster a decision named before the new one joined. */
export function describeLinkDecisions(tree: TopicTree, decisions: readonly LinkDecision[]): TreeDecision[] {
  return decisions.map(decision => {
    const { cluster_id, joined, candidate } = weighDecision(decision);
    if (candidate === null) return { cluster_id, joined, candidate };
    const { member_ids, ...weighed } = candidate;
    const held = (id: string) => (tree.clusters.get(id)?.story_ids.size ?? 0) > 0;
    const founderStoryId = tree.events.get(candidate.event_id)!.founder_story_id;
    const newest = member_ids.slice(1).filter(held).map(id => tree.clusters.get(id)!)
      .sort((a, b) => b.last_report_at.localeCompare(a.last_report_at) || a.id.localeCompare(b.id))
      .slice(0, NEWEST_CLUSTERS).map(cluster => cluster.id);
    const members = [candidate.founder_cluster_id, ...newest].filter(held).map(id => {
      const story = shownStory(tree, id, founderStoryId);
      return { cluster_id: id, story_id: story.id, day: story.day };
    });
    return { cluster_id, joined, candidate: members.length > 0 ? { ...weighed, members } : null };
  });
}
