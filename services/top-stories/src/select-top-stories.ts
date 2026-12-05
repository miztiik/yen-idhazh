/** Which stories earn the day's Top stories slots from clusters, watchlist subjects and rank scores? */
import { datedToUtcDay, freshnessMultiplier, previousUtcDay } from "./compute-freshness";
import {
  SelectTopStoriesRequestSchema,
  SelectTopStoriesResponseSchema,
  TOP_STORIES_ALGORITHM,
  TOP_STORIES_CONTRACT_VERSION,
} from "./declare-selection-contracts";
import type {
  LeadReasonKind,
  OmittedTopStory,
  SelectedTopStory,
  SelectTopStoriesRequest,
  SelectTopStoriesRequestInput,
  SelectTopStoriesResponse,
  StoryClusterSignal,
  TopStoriesPolicy,
  TopStoryCandidateItem,
} from "./declare-selection-contracts";
import { buildSubjectClusters, compareCodeUnits, isReadableTitle } from "./match-watchlist-subjects";
import type { SubjectCluster } from "./match-watchlist-subjects";

const COUNT_WORDS = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
] as const;

const COLLAPSE_COSINE_FLOOR = 0.999;
const COLLAPSE_OUTLET_FLOOR = 3;

type LeadCandidate = {
  readonly item: TopStoryCandidateItem;
  readonly desk: string;
  readonly clusterAnchorItemId: string;
  readonly matchedSubjects: readonly string[];
  readonly sharedSubjectTerm: number;
  readonly multiOutletTerm: number;
  readonly alsoCoveredBy: number | null;
  readonly faithfulOutletsToday: number;
  readonly freshness: number;
  readonly score: number;
  readonly reason: string;
  readonly reasonKind: LeadReasonKind;
  readonly fromDeskFallback: boolean;
  readonly fromYesterday: boolean;
};

function spelled(count: number): string {
  const word = count >= 1 && count < COUNT_WORDS.length ? COUNT_WORDS[count] : undefined;
  return word ?? String(count);
}

function capitalise(word: string): string {
  return word.length === 0 ? word : `${word[0]!.toUpperCase()}${word.slice(1)}`;
}

function filedDeskOf(item: TopStoryCandidateItem): string {
  return item.desk ?? item.vertical;
}

function strongestSubjectCluster(clusters: readonly SubjectCluster[]): SubjectCluster {
  let best = clusters[0]!;
  for (let index = 1; index < clusters.length; index++) {
    const candidate = clusters[index]!;
    if (
      candidate.sources.size > best.sources.size
      || (candidate.sources.size === best.sources.size && compareCodeUnits(candidate.entity, best.entity) > 0)
    ) {
      best = candidate;
    }
  }
  return best;
}

function isCollapsedBoilerplateCluster(
  cluster: StoryClusterSignal | undefined,
  policy: TopStoriesPolicy,
): boolean {
  if (cluster === undefined || cluster.total_outlets_today < COLLAPSE_OUTLET_FLOOR) {
    return false;
  }
  if (cluster.unique_summary_count !== 1) {
    return false;
  }
  return (
    cluster.median_summary_words < policy.lead_cluster_min_summary_words
    || (cluster.centroid_mean_cosine ?? 0) >= COLLAPSE_COSINE_FLOOR
  );
}

function checkEligibility(
  item: TopStoryCandidateItem,
  cluster: StoryClusterSignal | undefined,
  policy: TopStoriesPolicy,
): string | null {
  if (item.band !== "high" && item.band !== "medium") {
    return "band-low";
  }
  if (item.truncated) {
    return "truncated";
  }
  if (item.time_source !== "feed") {
    return "clock-not-the-feed";
  }
  if (item.same_story_as !== null) {
    return "folded-into-cluster";
  }
  if (!isReadableTitle(item.title) || !item.summary_has_readable_text) {
    return "degenerate-text";
  }
  if (isCollapsedBoilerplateCluster(cluster, policy)) {
    return "collapsed-boilerplate-cluster";
  }
  return null;
}

function computeDeskLeads(items: readonly TopStoryCandidateItem[]): Map<string, string> {
  const bestByDesk = new Map<string, TopStoryCandidateItem>();
  for (const item of items) {
    if (item.same_story_as !== null || !isReadableTitle(item.title) || !item.summary_has_readable_text) {
      continue;
    }
    const desk = filedDeskOf(item);
    const held = bestByDesk.get(desk);
    if (held === undefined) {
      bestByDesk.set(desk, item);
      continue;
    }
    const itemRank = item.rank_score ?? 0;
    const heldRank = held.rank_score ?? 0;
    if (itemRank > heldRank || (itemRank === heldRank && compareCodeUnits(item.item_id, held.item_id) < 0)) {
      bestByDesk.set(desk, item);
    }
  }
  const deskLeads = new Map<string, string>();
  for (const [desk, item] of bestByDesk) {
    deskLeads.set(desk, item.item_id);
  }
  return deskLeads;
}

function computeMultiOutletTerm(faithfulOutletsToday: number, policy: TopStoriesPolicy): number {
  if (faithfulOutletsToday < policy.lead_multi_outlet_floor || policy.lead_multi_outlet_weight <= 0) {
    return 0;
  }
  const raw = policy.lead_multi_outlet_weight * Math.log1p(faithfulOutletsToday - policy.lead_multi_outlet_floor + 1);
  return Math.min(policy.lead_multi_outlet_cap, raw);
}

function resolveReason(input: {
  item: TopStoryCandidateItem;
  desk: string;
  faithfulOutletsToday: number;
  matchedClusters: readonly SubjectCluster[];
  qualifyingClusters: readonly SubjectCluster[];
  deskLeads: ReadonlyMap<string, string>;
  deskNames: Readonly<Record<string, string>>;
  policy: TopStoriesPolicy;
}): { reason: string; reasonKind: LeadReasonKind; fromDeskFallback: boolean } | null {
  const { item, desk, faithfulOutletsToday, matchedClusters, qualifyingClusters, deskLeads, deskNames, policy } = input;
  if (faithfulOutletsToday >= policy.lead_multi_outlet_floor) {
    return {
      reason: `${capitalise(spelled(faithfulOutletsToday))} of our sources covered this story today.`,
      reasonKind: "multi-outlet-cluster",
      fromDeskFallback: false,
    };
  }
  if (qualifyingClusters.length > 0) {
    const best = strongestSubjectCluster(qualifyingClusters);
    return {
      reason: `${capitalise(spelled(best.itemIds.length))} of today's stories are about ${best.displayName}.`,
      reasonKind: "shared-subject",
      fromDeskFallback: false,
    };
  }
  if (matchedClusters.length > 0) {
    const best = strongestSubjectCluster(matchedClusters);
    return {
      reason: `${best.displayName} is on our watchlist.`,
      reasonKind: "watchlist",
      fromDeskFallback: false,
    };
  }
  if ((item.carried_by ?? 0) >= 2) {
    return {
      reason: `The same report reached us through ${spelled(item.carried_by!)} of our feeds.`,
      reasonKind: "carried-by",
      fromDeskFallback: false,
    };
  }
  if (deskLeads.get(desk) === item.item_id) {
    const deskLabel = deskNames[desk] ?? desk;
    return {
      reason: `The lead story on our ${deskLabel} desk.`,
      reasonKind: "desk-fallback",
      fromDeskFallback: true,
    };
  }
  return null;
}

function compareCandidates(left: LeadCandidate, right: LeadCandidate): number {
  if (right.score !== left.score) return right.score - left.score;
  const rightCarried = right.item.carried_by ?? 0;
  const leftCarried = left.item.carried_by ?? 0;
  if (rightCarried !== leftCarried) return rightCarried - leftCarried;
  const leftBand = left.item.band === "high" ? 0 : 1;
  const rightBand = right.item.band === "high" ? 0 : 1;
  if (leftBand !== rightBand) return leftBand - rightBand;
  const publishedOrder = compareCodeUnits(right.item.published_at ?? "", left.item.published_at ?? "");
  if (publishedOrder !== 0) return publishedOrder;
  return compareCodeUnits(left.item.item_id, right.item.item_id);
}

function takeCappedLeads(
  ordered: readonly LeadCandidate[],
  policy: TopStoriesPolicy,
): { chosen: LeadCandidate[]; capped: Map<string, string> } {
  const chosen: LeadCandidate[] = [];
  const capped = new Map<string, string>();
  const perDesk = new Map<string, number>();
  const usedSources = new Set<string>();
  const usedClusters = new Set<string>();
  const usedSubjects = new Set<string>();
  let yesterdayCount = 0;
  const setAside: LeadCandidate[] = [];

  const capRefusal = (candidate: LeadCandidate): string | null => {
    if (chosen.length >= policy.leading_stories) {
      return "block-full";
    }
    if ((perDesk.get(candidate.desk) ?? 0) >= policy.leading_per_desk) {
      return `desk-full:${candidate.desk}`;
    }
    if (usedSources.has(candidate.item.source_id)) {
      return `source-already-leading:${candidate.item.source_id}`;
    }
    if (usedClusters.has(candidate.clusterAnchorItemId)) {
      return `cluster-already-leading:${candidate.clusterAnchorItemId}`;
    }
    for (const subject of candidate.matchedSubjects) {
      if (usedSubjects.has(subject)) {
        return `subject-already-leading:${subject}`;
      }
    }
    return null;
  };

  const accept = (candidate: LeadCandidate): void => {
    chosen.push(candidate);
    perDesk.set(candidate.desk, (perDesk.get(candidate.desk) ?? 0) + 1);
    usedSources.add(candidate.item.source_id);
    usedClusters.add(candidate.clusterAnchorItemId);
    for (const subject of candidate.matchedSubjects) {
      usedSubjects.add(subject);
    }
  };

  for (const candidate of ordered) {
    const refusal = capRefusal(candidate);
    if (refusal !== null) {
      capped.set(candidate.item.item_id, refusal);
      continue;
    }
    if (candidate.fromYesterday && yesterdayCount >= policy.lead_max_yesterday) {
      setAside.push(candidate);
      continue;
    }
    accept(candidate);
    if (candidate.fromYesterday) {
      yesterdayCount += 1;
    }
  }

  for (const candidate of setAside) {
    const refusal = capRefusal(candidate);
    if (refusal === null) {
      accept(candidate);
    } else {
      capped.set(candidate.item.item_id, refusal);
    }
  }

  return { chosen, capped };
}

function buildOmittedList(omitted: ReadonlyMap<string, string>): OmittedTopStory[] {
  return [...omitted.entries()]
    .sort(([left], [right]) => compareCodeUnits(left, right))
    .map(([item_id, refusal]) => ({ item_id, refusal }));
}

export function selectTopStories(input: SelectTopStoriesRequestInput): SelectTopStoriesResponse {
  const request: SelectTopStoriesRequest = SelectTopStoriesRequestSchema.parse(input);
  const { policy } = request;
  const yesterday = previousUtcDay(request.date);

  const clusterByAnchor = new Map<string, StoryClusterSignal>();
  const anchorByMember = new Map<string, string>();
  for (const cluster of request.story_clusters) {
    clusterByAnchor.set(cluster.anchor_item_id, cluster);
    for (const memberId of cluster.member_item_ids) {
      anchorByMember.set(memberId, cluster.anchor_item_id);
    }
  }

  const subjectClusters = buildSubjectClusters(request.items, request.watchlist);
  const clustersByItem = new Map<string, SubjectCluster[]>();
  for (const cluster of subjectClusters) {
    for (const itemId of cluster.itemIds) {
      let entries = clustersByItem.get(itemId);
      if (entries === undefined) {
        entries = [];
        clustersByItem.set(itemId, entries);
      }
      entries.push(cluster);
    }
  }

  const deskLeads = computeDeskLeads(request.items);
  const omitted = new Map<string, string>();
  const candidates: LeadCandidate[] = [];

  for (const item of request.items) {
    const clusterAnchorItemId = anchorByMember.get(item.item_id) ?? item.item_id;
    const cluster = clusterByAnchor.get(clusterAnchorItemId);
    const refusal = checkEligibility(item, cluster, policy);
    if (refusal !== null) {
      omitted.set(item.item_id, refusal);
      continue;
    }

    const desk = filedDeskOf(item);
    const faithfulOutletsToday = cluster?.faithful_outlets_today ?? 1;
    const alsoCoveredBy = cluster === undefined ? null : Math.max(0, cluster.total_outlets_today - 1);
    const matchedClusters = clustersByItem.get(item.item_id) ?? [];
    const qualifyingClusters = matchedClusters.filter(entry => entry.sources.size >= policy.lead_cluster_floor);

    const resolvedReason = resolveReason({
      item,
      desk,
      faithfulOutletsToday,
      matchedClusters,
      qualifyingClusters,
      deskLeads,
      deskNames: request.desk_names,
      policy,
    });
    if (resolvedReason === null) {
      omitted.set(item.item_id, "no-true-reason");
      continue;
    }

    // Largest single qualifying watchlist weight, never a sum across subjects.
    const sharedSubjectTerm = qualifyingClusters.length > 0 ? policy.lead_shared_subject_weight : 0;
    const multiOutletTerm = computeMultiOutletTerm(faithfulOutletsToday, policy);
    const freshness = freshnessMultiplier(item.published_at, request.now, policy);
    const worth = policy.lead_rank_weight * (item.rank_score ?? 0) + sharedSubjectTerm + multiOutletTerm;

    candidates.push({
      item,
      desk,
      clusterAnchorItemId,
      matchedSubjects: matchedClusters.map(entry => entry.entity),
      sharedSubjectTerm,
      multiOutletTerm,
      alsoCoveredBy,
      faithfulOutletsToday,
      freshness,
      score: worth * freshness,
      reason: resolvedReason.reason,
      reasonKind: resolvedReason.reasonKind,
      fromDeskFallback: resolvedReason.fromDeskFallback,
      fromYesterday: datedToUtcDay(item.published_at, yesterday),
    });
  }

  candidates.sort(compareCandidates);
  const { chosen, capped } = takeCappedLeads(candidates, policy);
  for (const [itemId, refusal] of capped) {
    omitted.set(itemId, refusal);
  }

  if (chosen.length < policy.leading_min) {
    for (const candidate of chosen) {
      omitted.set(candidate.item.item_id, "block-under-leading-min");
    }
    return SelectTopStoriesResponseSchema.parse({
      version: TOP_STORIES_CONTRACT_VERSION,
      algorithm: TOP_STORIES_ALGORITHM,
      algorithm_version: TOP_STORIES_CONTRACT_VERSION,
      date: request.date,
      leads: [],
      omitted: buildOmittedList(omitted),
      stats: {
        candidate_count: candidates.length,
        selected_count: 0,
        real_reason_count: 0,
        from_yesterday_count: 0,
        under_leading_min: true,
      },
    });
  }

  const leads: SelectedTopStory[] = chosen.map((candidate, index) => ({
    position: index + 1,
    item_id: candidate.item.item_id,
    reason: candidate.reason,
    reason_kind: candidate.reasonKind,
    desk: candidate.desk,
    source_id: candidate.item.source_id,
    score: candidate.score,
    rank_score: candidate.item.rank_score,
    shared_subject_term: candidate.sharedSubjectTerm,
    multi_outlet_term: candidate.multiOutletTerm,
    also_covered_by: candidate.alsoCoveredBy,
    faithful_outlets_today: candidate.faithfulOutletsToday,
    freshness: candidate.freshness,
    from_yesterday: candidate.fromYesterday,
    from_desk_fallback: candidate.fromDeskFallback,
    cluster_anchor_item_id: candidate.clusterAnchorItemId,
    matched_subjects: [...candidate.matchedSubjects],
  }));

  return SelectTopStoriesResponseSchema.parse({
    version: TOP_STORIES_CONTRACT_VERSION,
    algorithm: TOP_STORIES_ALGORITHM,
    algorithm_version: TOP_STORIES_CONTRACT_VERSION,
    date: request.date,
    leads,
    omitted: buildOmittedList(omitted),
    stats: {
      candidate_count: candidates.length,
      selected_count: leads.length,
      real_reason_count: leads.filter(lead => !lead.from_desk_fallback).length,
      from_yesterday_count: leads.filter(lead => lead.from_yesterday).length,
      under_leading_min: false,
    },
  });
}
