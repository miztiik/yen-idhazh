/** Which event, if any, does a new story cluster join, by the founder floor and the recent-member rule? */
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createHash } from "node:crypto";
import { cosine, meanCosine } from "./compare-vectors";
import type { SeriesRule } from "./compare-series-headlines";
import { countSharedNames, type Name } from "./count-shared-names";

export type JoinPolicy = {
  founder_floor: number;
  link_similarity: number;
  anchored_similarity: number;
  anchored_shared: number;
};

export type ArrivingCluster = { centroid: readonly number[]; names: readonly Name[] };

export type CandidateEvent = {
  event_id: string;
  founder: readonly number[];
  sum: readonly number[];
  /** `mean`: the vector is the mean direction of several members, so its dot product is their mean cosine. */
  recent: readonly { vector: readonly number[]; names: readonly Name[]; mean?: true }[];
};

export type CandidateScore = {
  event_id: string;
  founder_similarity: number;
  /** To the centroid of the event's contributions; the weight of the join. */
  similarity: number;
  recent_passed: number;
  recent_members: number;
  /** The most names shared with any one recent member. */
  shared_names: number;
  passes: boolean;
};

export type JoinDecision = { joined: CandidateScore | null; candidates: CandidateScore[] };

/** Weights and changes name the rule they came from, the series rule included while it applies. */
export const nameJoinRule = ({ series, ...policy }: JoinPolicy & { recent_members: number; series: SeriesRule | null }) =>
  `join-${createHash("sha256")
    .update(canonicalSimilarityJson(series === null ? policy : { ...policy, series }, false))
    .digest("hex").slice(0, 12)}`;

export function scoreCandidate(cluster: ArrivingCluster, event: CandidateEvent, policy: JoinPolicy): CandidateScore {
  const founder = cosine(cluster.centroid, event.founder);
  const members = event.recent.map(member => {
    const similarity = member.mean ? meanCosine(cluster.centroid, member.vector) : cosine(cluster.centroid, member.vector);
    const shared = countSharedNames(cluster.names, member.names);
    const passes = similarity >= policy.link_similarity
      || (similarity >= policy.anchored_similarity && shared >= policy.anchored_shared);
    return { shared, passes };
  });
  const passed = members.filter(member => member.passes).length;
  return {
    event_id: event.event_id,
    founder_similarity: founder,
    similarity: cosine(cluster.centroid, event.sum),
    recent_passed: passed,
    recent_members: members.length,
    shared_names: Math.max(0, ...members.map(member => member.shared)),
    // Late developments still join through the founder floor; a chain that drifted from its founder does not.
    passes: founder >= policy.founder_floor && passed * 2 > members.length,
  };
}

export function joinStoryCluster(
  cluster: ArrivingCluster, events: readonly CandidateEvent[], policy: JoinPolicy,
): JoinDecision {
  const candidates = events.map(event => scoreCandidate(cluster, event, policy))
    .sort((a, b) => b.similarity - a.similarity || b.founder_similarity - a.founder_similarity
      || a.event_id.localeCompare(b.event_id));
  return { joined: candidates.find(candidate => candidate.passes) ?? null, candidates };
}
