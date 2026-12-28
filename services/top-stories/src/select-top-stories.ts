/** Which stories earn the day's Top stories slots from clusters, watchlist subjects and rank scores? */
import { datedToUtcDay, freshnessMultiplier, hoursBetween, previousUtcDay } from "./compute-freshness";
import {
  SelectTopStoriesRequestSchema,
  SelectTopStoriesResponseSchema,
  TOP_STORIES_ALGORITHM,
  TOP_STORIES_ALGORITHM_VERSION,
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

type EligibilityRefusal =
  | "band-low"
  | "truncated"
  | "clock-not-the-feed"
  | "folded-into-cluster"
  | "degenerate-text"
  | "collapsed-boilerplate-cluster";

type CapKind =
  | "block-full"
  | "desk-full"
  | "source-cap"
  | "cluster-cap"
  | "subject-cap";

type CapDecision = {
  readonly kind: CapKind;
  readonly refusal: string;
};

type CapCounts = {
  omitted_desk_full: number;
  omitted_source_cap: number;
  omitted_cluster_cap: number;
  omitted_subject_cap: number;
  omitted_block_full: number;
};

type LeadDraft = {
  readonly item: TopStoryCandidateItem;
  readonly clusterAnchorItemId: string;
  readonly primarySubjectId: string | null;
  readonly matchedSubjects: readonly string[];
  readonly reachTerm: number;
  readonly todayTerm: number;
  readonly freshnessTerm: number;
  readonly watchedTerm: number;
  readonly alsoCoveredBy: number | null;
  readonly faithfulOutletsToday: number;
  readonly newsroomsToday: number;
  readonly storyNewsrooms: number;
  readonly ageHours: number | null;
  readonly freshness: number;
  readonly reason: string;
  readonly reasonKind: LeadReasonKind;
  readonly reasonSubject: string | null;
  readonly fromDeskFallback: boolean;
  readonly fromYesterday: boolean;
};

/** A draft ranked against every other draft, which the article term needs. */
type LeadCandidate = LeadDraft & {
  readonly articleTerm: number;
  readonly score: number;
};

function spelled(count: number): string {
  const word = count >= 1 && count < COUNT_WORDS.length ? COUNT_WORDS[count] : undefined;
  return word ?? String(count);
}

function capitalise(word: string): string {
  return word.length === 0 ? word : `${word[0]!.toUpperCase()}${word.slice(1)}`;
}

/** 0 for one newsroom and 1 from `fullNewsrooms` up; on a log scale, so early newsrooms count for more. */
function newsroomShare(newsrooms: number, fullNewsrooms: number): number {
  return Math.min(1, Math.log(newsrooms) / Math.log(fullNewsrooms));
}

/** The share of the other candidates whose rank score is below this one; a missing score is below every score. */
function articlePercentile(rankScore: number | null, rankScores: readonly (number | null)[]): number {
  if (rankScore === null) return 0;
  if (rankScores.length === 1) return 1;
  const below = rankScores.filter(other => other === null || other < rankScore).length;
  return below / (rankScores.length - 1);
}

/** The newest report in today's group, so a story newsrooms are still adding to stays fresh. */
function newestPublishedAt(
  memberItemIds: readonly string[],
  itemsById: ReadonlyMap<string, TopStoryCandidateItem>,
): string | null {
  let newest: string | null = null;
  for (const itemId of memberItemIds) {
    const publishedAt = itemsById.get(itemId)?.published_at ?? null;
    if (publishedAt !== null && (newest === null || Date.parse(publishedAt) > Date.parse(newest))) {
      newest = publishedAt;
    }
  }
  return newest;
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
): EligibilityRefusal | null {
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
    const desk = item.section_id;
    if (desk === null) continue;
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

function resolveReason(input: {
  item: TopStoryCandidateItem;
  newsroomsToday: number;
  storyNewsrooms: number;
  matchedClusters: readonly SubjectCluster[];
  qualifyingClusters: readonly SubjectCluster[];
  deskLeads: ReadonlyMap<string, string>;
  deskNames: Readonly<Record<string, string>>;
  policy: TopStoriesPolicy;
}): { reason: string; reasonKind: LeadReasonKind; reasonSubject: string | null; fromDeskFallback: boolean } | null {
  const { item, newsroomsToday, storyNewsrooms, matchedClusters, qualifyingClusters, deskLeads, deskNames, policy } =
    input;
  if (storyNewsrooms >= policy.lead_multi_outlet_floor) {
    const covered = `${capitalise(spelled(storyNewsrooms))} of our sources covered this story`;
    return {
      reason: storyNewsrooms === newsroomsToday
        ? `${covered} today.`
        : `${covered}, ${spelled(newsroomsToday)} of them today.`,
      reasonKind: "multi-outlet-cluster",
      reasonSubject: null,
      fromDeskFallback: false,
    };
  }
  if (qualifyingClusters.length > 0) {
    const best = strongestSubjectCluster(qualifyingClusters);
    return {
      reason: `${capitalise(spelled(best.itemIds.length))} of today's stories are about ${best.displayName}.`,
      reasonKind: "shared-subject",
      reasonSubject: best.displayName,
      fromDeskFallback: false,
    };
  }
  if (matchedClusters.length > 0) {
    const best = strongestSubjectCluster(matchedClusters);
    return {
      reason: `${best.displayName} is on our watchlist.`,
      reasonKind: "watchlist",
      reasonSubject: best.displayName,
      fromDeskFallback: false,
    };
  }
  if ((item.carried_by ?? 0) >= 2) {
    return {
      reason: `The same report reached us through ${spelled(item.carried_by!)} of our feeds.`,
      reasonKind: "carried-by",
      reasonSubject: null,
      fromDeskFallback: false,
    };
  }
  const desk = item.section_id;
  if (desk !== null && deskLeads.get(desk) === item.item_id) {
    const deskLabel = deskNames[desk] ?? desk;
    return {
      reason: `The lead story on our ${deskLabel} desk.`,
      reasonKind: "desk-fallback",
      reasonSubject: null,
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
): {
  chosen: LeadCandidate[];
  capped: Map<string, string>;
  capCounts: CapCounts;
  yesterdayOverflowCount: number;
  bestBlockFullScore: number | null;
  diversityCappedScores: number[];
} {
  const chosen: LeadCandidate[] = [];
  const capped = new Map<string, string>();
  const capCounts: CapCounts = {
    omitted_desk_full: 0,
    omitted_source_cap: 0,
    omitted_cluster_cap: 0,
    omitted_subject_cap: 0,
    omitted_block_full: 0,
  };
  let bestBlockFullScore: number | null = null;
  const diversityCappedScores: number[] = [];
  const perDesk = new Map<string, number>();
  const usedSources = new Set<string>();
  const usedClusters = new Set<string>();
  const usedSubjects = new Set<string>();
  let yesterdayCount = 0;
  let yesterdayOverflowCount = 0;
  const setAside: LeadCandidate[] = [];

  const capRefusal = (candidate: LeadCandidate): CapDecision | null => {
    if (chosen.length >= policy.leading_stories) {
      return { kind: "block-full", refusal: "block-full" };
    }
    const desk = candidate.item.section_id;
    if (desk !== null && (perDesk.get(desk) ?? 0) >= policy.leading_per_desk) {
      return { kind: "desk-full", refusal: `desk-full:${desk}` };
    }
    if (usedSources.has(candidate.item.source_id)) {
      return { kind: "source-cap", refusal: `source-already-leading:${candidate.item.source_id}` };
    }
    if (usedClusters.has(candidate.clusterAnchorItemId)) {
      return { kind: "cluster-cap", refusal: `cluster-already-leading:${candidate.clusterAnchorItemId}` };
    }
    for (const subject of candidate.matchedSubjects) {
      if (usedSubjects.has(subject)) {
        return { kind: "subject-cap", refusal: `subject-already-leading:${subject}` };
      }
    }
    return null;
  };

  const recordCap = (candidate: LeadCandidate, decision: CapDecision): void => {
    capped.set(candidate.item.item_id, decision.refusal);
    switch (decision.kind) {
      case "block-full":
        capCounts.omitted_block_full += 1;
        if (bestBlockFullScore === null || candidate.score > bestBlockFullScore) {
          bestBlockFullScore = candidate.score;
        }
        return;
      case "desk-full":
        capCounts.omitted_desk_full += 1;
        diversityCappedScores.push(candidate.score);
        return;
      case "source-cap":
        capCounts.omitted_source_cap += 1;
        diversityCappedScores.push(candidate.score);
        return;
      case "cluster-cap":
        capCounts.omitted_cluster_cap += 1;
        diversityCappedScores.push(candidate.score);
        return;
      case "subject-cap":
        capCounts.omitted_subject_cap += 1;
        diversityCappedScores.push(candidate.score);
        return;
    }
  };

  const accept = (candidate: LeadCandidate): void => {
    chosen.push(candidate);
    const desk = candidate.item.section_id;
    if (desk !== null) perDesk.set(desk, (perDesk.get(desk) ?? 0) + 1);
    usedSources.add(candidate.item.source_id);
    usedClusters.add(candidate.clusterAnchorItemId);
    for (const subject of candidate.matchedSubjects) {
      usedSubjects.add(subject);
    }
  };

  for (const candidate of ordered) {
    const decision = capRefusal(candidate);
    if (decision !== null) {
      recordCap(candidate, decision);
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
    const decision = capRefusal(candidate);
    if (decision === null) {
      accept(candidate);
      yesterdayOverflowCount += 1;
    } else {
      recordCap(candidate, decision);
    }
  }

  return {
    chosen,
    capped,
    capCounts,
    yesterdayOverflowCount,
    bestBlockFullScore,
    diversityCappedScores,
  };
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
  const itemsById = new Map(request.items.map(item => [item.item_id, item]));
  const omitted = new Map<string, string>();
  const drafts: LeadDraft[] = [];
  const eligibleMultiOutletClusters = new Set<string>();
  let eligibleItems = 0;
  let omittedBandLow = 0;
  let omittedTruncated = 0;
  let omittedClockNotFeed = 0;
  let omittedFoldedIntoCluster = 0;
  let omittedDegenerateText = 0;
  let omittedBoilerplateCluster = 0;
  let omittedNoReason = 0;

  for (const item of request.items) {
    const clusterAnchorItemId = anchorByMember.get(item.item_id) ?? item.item_id;
    const cluster = clusterByAnchor.get(clusterAnchorItemId);
    const refusal = checkEligibility(item, cluster, policy);
    if (refusal !== null) {
      omitted.set(item.item_id, refusal);
      switch (refusal) {
        case "band-low":
          omittedBandLow += 1;
          break;
        case "truncated":
          omittedTruncated += 1;
          break;
        case "clock-not-the-feed":
          omittedClockNotFeed += 1;
          break;
        case "folded-into-cluster":
          omittedFoldedIntoCluster += 1;
          break;
        case "degenerate-text":
          omittedDegenerateText += 1;
          break;
        case "collapsed-boilerplate-cluster":
          omittedBoilerplateCluster += 1;
          break;
      }
      continue;
    }
    eligibleItems += 1;

    const newsroomsToday = cluster?.newsrooms_today ?? 1;
    const storyNewsrooms = cluster?.story_newsrooms ?? 1;
    if (storyNewsrooms >= policy.lead_multi_outlet_floor) {
      eligibleMultiOutletClusters.add(clusterAnchorItemId);
    }
    const faithfulOutletsToday = cluster?.faithful_outlets_today ?? 1;
    const alsoCoveredBy = cluster === undefined ? null : Math.max(0, cluster.total_outlets_today - 1);
    const matchedClusters = clustersByItem.get(item.item_id) ?? [];
    const qualifyingClusters = matchedClusters.filter(entry => entry.sources.size >= policy.lead_cluster_floor);

    const resolvedReason = resolveReason({
      item,
      newsroomsToday,
      storyNewsrooms,
      matchedClusters,
      qualifyingClusters,
      deskLeads,
      deskNames: request.desk_names,
      policy,
    });
    if (resolvedReason === null) {
      omitted.set(item.item_id, "no-true-reason");
      omittedNoReason += 1;
      continue;
    }

    const primarySubjectId = qualifyingClusters.length > 0
      ? strongestSubjectCluster(qualifyingClusters).entity
      : matchedClusters.length > 0
        ? strongestSubjectCluster(matchedClusters).entity
        : null;
    const newest = newestPublishedAt(cluster?.member_item_ids ?? [item.item_id], itemsById);
    const ageHours = newest === null ? null : Math.max(0, hoursBetween(request.now, newest));
    const freshness = freshnessMultiplier(newest, request.now, policy);

    drafts.push({
      item,
      clusterAnchorItemId,
      primarySubjectId,
      matchedSubjects: matchedClusters.map(entry => entry.entity),
      reachTerm: policy.lead_reach_weight * newsroomShare(storyNewsrooms, policy.lead_full_newsrooms),
      todayTerm: policy.lead_today_weight * newsroomShare(newsroomsToday, policy.lead_full_newsrooms),
      freshnessTerm: policy.lead_freshness_weight * freshness,
      // One qualifying watched subject earns the whole weight; a second adds nothing.
      watchedTerm: qualifyingClusters.length > 0 ? policy.lead_watched_weight : 0,
      alsoCoveredBy,
      faithfulOutletsToday,
      newsroomsToday,
      storyNewsrooms,
      ageHours,
      freshness,
      reason: resolvedReason.reason,
      reasonKind: resolvedReason.reasonKind,
      reasonSubject: resolvedReason.reasonSubject,
      fromDeskFallback: resolvedReason.fromDeskFallback,
      fromYesterday: datedToUtcDay(item.published_at, yesterday),
    });
  }

  const rankScores = drafts.map(draft => draft.item.rank_score);
  const candidates: LeadCandidate[] = drafts.map(draft => {
    const articleTerm = policy.lead_article_weight * articlePercentile(draft.item.rank_score, rankScores);
    const total = draft.reachTerm + draft.todayTerm + draft.freshnessTerm + articleTerm + draft.watchedTerm;
    // Weights sum to 1 only within a floating-point tolerance.
    return { ...draft, articleTerm, score: Math.min(1, total) };
  });

  candidates.sort(compareCandidates);
  const {
    chosen,
    capped,
    capCounts,
    yesterdayOverflowCount,
    bestBlockFullScore,
    diversityCappedScores,
  } = takeCappedLeads(candidates, policy);
  for (const [itemId, refusal] of capped) {
    omitted.set(itemId, refusal);
  }

  const sharedStats = {
    items_in: request.items.length,
    eligible_items: eligibleItems,
    candidate_count: candidates.length,
    eligible_multi_outlet_clusters: eligibleMultiOutletClusters.size,
    omitted_band_low: omittedBandLow,
    omitted_truncated: omittedTruncated,
    omitted_clock_not_feed: omittedClockNotFeed,
    omitted_folded_into_cluster: omittedFoldedIntoCluster,
    omitted_degenerate_text: omittedDegenerateText,
    omitted_boilerplate_cluster: omittedBoilerplateCluster,
    omitted_no_reason: omittedNoReason,
    ...capCounts,
  };

  if (chosen.length < policy.leading_min) {
    for (const candidate of chosen) {
      omitted.set(candidate.item.item_id, "block-under-leading-min");
    }
    return SelectTopStoriesResponseSchema.parse({
      version: TOP_STORIES_CONTRACT_VERSION,
      algorithm: TOP_STORIES_ALGORITHM,
      algorithm_version: TOP_STORIES_ALGORITHM_VERSION,
      date: request.date,
      leads: [],
      omitted: buildOmittedList(omitted),
      stats: {
        ...sharedStats,
        selected_count: 0,
        real_reason_count: 0,
        from_yesterday_count: 0,
        yesterday_overflow_count: 0,
        under_leading_min: true,
        selected_multi_outlet_clusters: 0,
        cutoff_score: null,
        best_uncapped_omitted_score: null,
        capped_above_cutoff_count: 0,
        best_capped_score: null,
      },
    });
  }

  const leads: SelectedTopStory[] = chosen.map((candidate, index) => ({
    position: index + 1,
    item_id: candidate.item.item_id,
    reason: candidate.reason,
    reason_kind: candidate.reasonKind,
    reason_subject: candidate.reasonSubject,
    section_id: candidate.item.section_id,
    source_id: candidate.item.source_id,
    score: candidate.score,
    rank_score: candidate.item.rank_score,
    reach_term: candidate.reachTerm,
    today_term: candidate.todayTerm,
    freshness_term: candidate.freshnessTerm,
    article_term: candidate.articleTerm,
    watched_term: candidate.watchedTerm,
    also_covered_by: candidate.alsoCoveredBy,
    faithful_outlets_today: candidate.faithfulOutletsToday,
    newsrooms_today: candidate.newsroomsToday,
    story_newsrooms: candidate.storyNewsrooms,
    age_hours: candidate.ageHours,
    freshness: candidate.freshness,
    from_yesterday: candidate.fromYesterday,
    from_desk_fallback: candidate.fromDeskFallback,
    cluster_anchor_item_id: candidate.clusterAnchorItemId,
    primary_subject_id: candidate.primarySubjectId,
    matched_subjects: [...candidate.matchedSubjects],
  }));

  const cutoffScore = chosen[chosen.length - 1]!.score;
  let cappedAboveCutoffCount = 0;
  let bestCappedScore: number | null = null;
  for (const score of diversityCappedScores) {
    if (score > cutoffScore) {
      cappedAboveCutoffCount += 1;
      if (bestCappedScore === null || score > bestCappedScore) {
        bestCappedScore = score;
      }
    }
  }

  return SelectTopStoriesResponseSchema.parse({
    version: TOP_STORIES_CONTRACT_VERSION,
    algorithm: TOP_STORIES_ALGORITHM,
    algorithm_version: TOP_STORIES_ALGORITHM_VERSION,
    date: request.date,
    leads,
    omitted: buildOmittedList(omitted),
    stats: {
      ...sharedStats,
      selected_count: leads.length,
      real_reason_count: leads.filter(lead => !lead.from_desk_fallback).length,
      from_yesterday_count: leads.filter(lead => lead.from_yesterday).length,
      yesterday_overflow_count: yesterdayOverflowCount,
      under_leading_min: false,
      selected_multi_outlet_clusters: leads.filter(
        lead => lead.story_newsrooms >= policy.lead_multi_outlet_floor,
      ).length,
      cutoff_score: cutoffScore,
      best_uncapped_omitted_score: bestBlockFullScore,
      capped_above_cutoff_count: cappedAboveCutoffCount,
      best_capped_score: bestCappedScore,
    },
  });
}
