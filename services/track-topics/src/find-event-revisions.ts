/** Which split or merge does average-link clustering of story clusters suggest for one event, or for two? */
import { agnes } from "ml-hclust";
import { cosine, meanVector } from "./compare-vectors";
import { countSharedNames, type Name } from "./count-shared-names";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TreeSettings } from "./declare-tree-settings";

const DAY_MS = 86_400_000;

export type ClusterPoint = {
  id: string;
  /** The mean of its contributions' meaning vectors. */
  meaning: readonly number[];
  contributions: number;
  names: readonly Name[];
  stories: number;
  /** When its first story was observed. */
  created_at: string;
};

export type EventPoints = {
  id: string;
  founder: readonly number[];
  founder_cluster_id: string;
  clusters: readonly ClusterPoint[];
  /** The span of its reports, in ms. */
  first_at: number;
  last_at: number;
};

export type RevisionRule = TrackTopicsSettings["events"] & Pick<TreeSettings, "founder_floor" | "merge_gap_days">;

/** The part of an event anchored on its earliest cluster leaves it. */
export type EventSplit = { event_id: string; anchor_id: string; cluster_ids: string[]; founder_similarity: number };
export type EventMerge = { event_ids: [string, string]; founder_similarity: number };

/** Parts of item indexes that average-link clustering keeps together while their average similarity reaches `floor`. */
function clusterAverageLink(count: number, similarity: (a: number, b: number) => number, floor: number): number[][] {
  if (count < 2) return count === 0 ? [] : [[0]];
  let top = 1;
  const similarities = Array.from({ length: count }, () => new Array<number>(count).fill(1));
  for (let a = 0; a < count; a++) {
    for (let b = a + 1; b < count; b++) {
      const value = similarity(a, b);
      similarities[a]![b] = similarities[b]![a] = value;
      top = Math.max(top, value);
    }
  }
  // Average link merges the same when a constant is added, so a similarity lifted above 1 still gives distances.
  const distances = similarities.map((row, a) => row.map((value, b) => a === b ? 0 : top - value));
  return agnes(distances, { method: "average", isDistanceMatrix: true }).cut(top - floor)
    .map(part => part.indices().sort((a, b) => a - b))
    .sort((a, b) => a[0]! - b[0]!);
}

const byFirstReport = (a: ClusterPoint, b: ClusterPoint) =>
  a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

const storyCount = (clusters: readonly ClusterPoint[]) => clusters.reduce((total, cluster) => total + cluster.stories, 0);

/** The direction of the sum of every contribution. */
const centre = (clusters: readonly ClusterPoint[]) => meanVector(clusters.map(cluster =>
  cluster.meaning.map(value => value * Math.max(1, cluster.contributions))));

/**
 * A part leaves when average link keeps it apart from the founder's cluster at the founder floor and its centre no
 * longer reaches the founder. The ID stays with the founder's part, so when a leaving part holds more stories than
 * that one, the heir rule would move the ID and the whole split waits.
 */
export function findEventSplits(event: EventPoints, rule: RevisionRule): { splits: EventSplit[]; held: boolean } {
  const clusters = [...event.clusters].sort(byFirstReport);
  const founder = clusters.find(cluster => cluster.id === event.founder_cluster_id);
  if (clusters.length < 2 || founder === undefined) return { splits: [], held: false };
  const parts = clusterAverageLink(
    clusters.length, (a, b) => cosine(clusters[a]!.meaning, clusters[b]!.meaning), rule.founder_floor,
  ).map(part => part.map(index => clusters[index]!));
  const kept = parts.find(part => part.includes(founder))!;
  const leaving = parts.filter(part => part !== kept)
    .map(part => ({ part, similarity: cosine(centre(part), event.founder) }))
    .filter(({ similarity }) => similarity < rule.founder_floor);
  if (leaving.some(({ part }) => storyCount(part) > storyCount(kept))) return { splits: [], held: true };
  return {
    splits: leaving.map(({ part, similarity }) => ({
      event_id: event.id, anchor_id: part[0]!.id, cluster_ids: part.map(cluster => cluster.id),
      founder_similarity: similarity,
    })),
    held: false,
  };
}

/** Two events are close enough to compare when their reports lie near in time and their founders resemble. */
function mayMerge(
  a: Pick<EventPoints, "founder" | "first_at" | "last_at">, b: Pick<EventPoints, "founder" | "first_at" | "last_at">,
  rule: RevisionRule,
): boolean {
  const gap = Math.max(0, Math.max(a.first_at, b.first_at) - Math.min(a.last_at, b.last_at));
  return gap <= rule.merge_gap_days * DAY_MS && cosine(a.founder, b.founder) >= rule.founder_floor;
}

/**
 * Two events close in time, with close founders, merge when average-link clustering of both's clusters at the join
 * floor, with the join rule's lift for shared names, puts their founding clusters together.
 */
export function findEventMerge(a: EventPoints, b: EventPoints, rule: RevisionRule): EventMerge | null {
  if (!mayMerge(a, b, rule)) return null;
  const clusters = [...a.clusters, ...b.clusters].sort(byFirstReport);
  const founders = [a.founder_cluster_id, b.founder_cluster_id].map(id => clusters.findIndex(cluster => cluster.id === id));
  if (founders.includes(-1)) return null;
  const lift = Math.max(0, rule.link_similarity - rule.anchored_similarity);
  const score = (x: ClusterPoint, y: ClusterPoint) => cosine(x.meaning, y.meaning)
    + (countSharedNames(x.names, y.names) >= rule.anchored_shared ? lift : 0);
  const parts = clusterAverageLink(clusters.length, (i, j) => score(clusters[i]!, clusters[j]!), rule.link_similarity);
  if (!parts.some(part => founders.every(at => part.includes(at)))) return null;
  return { event_ids: a.id < b.id ? [a.id, b.id] : [b.id, a.id], founder_similarity: cosine(a.founder, b.founder) };
}
