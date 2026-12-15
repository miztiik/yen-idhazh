/** Verify ambiguous Stage-1 joins across cluster anchors and weakest cross-member witnesses. */
import {
  buildVerifiedStoryEventDecision,
  type StoryDecisionStratum,
  type StoryEventDecision,
  type StoryEventReasonCode,
  type StoryEventRelation,
  type StoryMergeAction,
  type StoryVerificationStatus,
} from "@idhazh/common-contracts";
import { checkStoryClusterDeadline, clusterStoryMembersWithTriggers, type MergeTraceStep } from "./cluster-story-members";
import { compareEventAnchors } from "./compare-event-anchors";
import type { Article, ArticleWindow, Cluster, ClusterDiagnostics, Recipe } from "./declare-cluster-contracts";
import type {
  StoryVerifierBatchOutcome,
  VerifiedPairResult,
  VerifierIdentity,
  VerifyPairInput,
} from "./declare-encoder-client-contracts";
import { measureClusterTopology } from "./measure-cluster-quality";
import { compareStoryStrength } from "./order-story-members";
import type { RepresentedWindow } from "./represent-articles";
import { storyDot, storyNorm, unitStoryVector } from "./score-story-vectors";
import { prepareStoryClusterGuards, scoreStoryClusterPair, scoreStoryWindow, type StoryScoring } from "./score-story-window";
import { publishedCasefold } from "./story-unicode";
import { summarizeStoryClusters } from "./summarize-story-clusters";

export type StoryPairVerifier = (
  pairs: readonly VerifyPairInput[],
  budget: { maxPairs: number; maxMs: number },
) => Promise<StoryVerifierBatchOutcome>;

type CanonicalWitness = {
  key: string;
  leftId: string;
  rightId: string;
};

type CachedWitnessOutcome = {
  result: VerifiedPairResult;
  verifier: VerifierIdentity | null;
};

const unorderedPairKey = (left: string, right: string) => left < right ? `${left}\0${right}` : `${right}\0${left}`;

function canonicalWitness(leftId: string, rightId: string): CanonicalWitness {
  return leftId < rightId
    ? { key: `${leftId}\0${rightId}`, leftId, rightId }
    : { key: `${rightId}\0${leftId}`, leftId: rightId, rightId: leftId };
}

function witnessList(anchorLeft: string, anchorRight: string, weakestLeft: string, weakestRight: string): CanonicalWitness[] {
  const anchor = canonicalWitness(anchorLeft, anchorRight);
  const weakest = canonicalWitness(weakestLeft, weakestRight);
  return anchor.key === weakest.key ? [anchor] : [anchor, weakest];
}

const VERIFIER_SUMMARY_MAX_CHARS = 750;
const VERIFIER_SUMMARY_MAX_SENTENCES = 2;

function selectVerifierLeadSummary(summary: string): string {
  const clean = summary.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (clean.length <= VERIFIER_SUMMARY_MAX_CHARS) {
    let sentences = 0;
    for (let idx = 0; idx < clean.length; idx++) {
      const ch = clean[idx]!;
      if ((ch === "." || ch === "!" || ch === "?") && (idx + 1 === clean.length || /\s/.test(clean[idx + 1]!))) {
        if (ch === "." && idx > 0 && idx + 1 < clean.length && /\d/.test(clean[idx - 1]!) && /\d/.test(clean[idx + 1]!)) {
          continue;
        }
        sentences++;
        if (sentences >= VERIFIER_SUMMARY_MAX_SENTENCES) {
          return clean.slice(0, idx + 1);
        }
      }
    }
    return clean;
  }
  const windowSlice = clean.slice(0, VERIFIER_SUMMARY_MAX_CHARS);
  let sentences = 0;
  let lastSentenceEnd = -1;
  for (let idx = 0; idx < windowSlice.length; idx++) {
    const ch = windowSlice[idx]!;
    if ((ch === "." || ch === "!" || ch === "?") && (idx + 1 === windowSlice.length || /\s/.test(windowSlice[idx + 1]!))) {
      if (ch === "." && idx > 0 && idx + 1 < windowSlice.length && /\d/.test(windowSlice[idx - 1]!) && /\d/.test(windowSlice[idx + 1]!)) {
        continue;
      }
      sentences++;
      lastSentenceEnd = idx + 1;
      if (sentences >= VERIFIER_SUMMARY_MAX_SENTENCES) {
        return windowSlice.slice(0, lastSentenceEnd);
      }
    }
  }
  if (lastSentenceEnd > 0) return windowSlice.slice(0, lastSentenceEnd);
  const lastSpace = windowSlice.lastIndexOf(" ");
  return lastSpace > 120 ? windowSlice.slice(0, lastSpace) : windowSlice;
}

function formatWitnessSource(article: Article): string {
  const title = article.title.trim();
  const raw = title ? `${title}\n${article.summary}` : article.summary;
  return raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
}

function stratumForMergeStep(step: MergeTraceStep): StoryDecisionStratum {
  if (step.sameOutlet) return "same_outlet_fold";
  if (step.trigger === "headline") return "headline_override";
  if (step.trigger === "title_relax") return "title_relaxed_merge";
  return "accepted_merge";
}

function combineWitnessOutcomes(
  witnesses: readonly CanonicalWitness[],
  cache: ReadonlyMap<string, CachedWitnessOutcome>,
  scoring: StoryScoring,
): {
  status: StoryVerificationStatus;
  relation: StoryEventRelation | null;
  reasonCode: StoryEventReasonCode | null;
  confidence: number | null;
  leftQuotes: string[];
  rightQuotes: string[];
  sanitizedLeft: string;
  sanitizedRight: string;
  verifier: VerifierIdentity | null;
  failingKeys: string[];
} {
  let verifier: VerifierIdentity | null = null;
  const failingKeys: string[] = [];
  let firstDifferent: { witness: CanonicalWitness; result: Extract<VerifiedPairResult, { status: "completed" }> } | null = null;
  let firstInsufficient: { witness: CanonicalWitness; result: Extract<VerifiedPairResult, { status: "completed" }> } | null = null;
  let firstNonCompleted: StoryVerificationStatus | null = null;
  let minSameConfidence = 1;
  let anchorSame: { witness: CanonicalWitness; result: Extract<VerifiedPairResult, { status: "completed" }> } | null = null;

  for (const witness of witnesses) {
    const entry = cache.get(witness.key);
    if (!entry) {
      firstNonCompleted ??= "budget_exhausted";
      continue;
    }
    verifier ??= entry.verifier;
    const { result } = entry;
    if (result.status !== "completed") {
      firstNonCompleted ??= result.status;
      continue;
    }
    if (result.event_relation === "different_event") {
      failingKeys.push(witness.key);
      firstDifferent ??= { witness, result };
    } else if (result.event_relation === "insufficient_evidence") {
      firstInsufficient ??= { witness, result };
    } else {
      minSameConfidence = Math.min(minSameConfidence, result.confidence);
      anchorSame ??= { witness, result };
    }
  }

  const primaryAnchor = witnesses[0]!;
  const defaultLeft = formatWitnessSource(scoring.byId.get(primaryAnchor.leftId)!.article);
  const defaultRight = formatWitnessSource(scoring.byId.get(primaryAnchor.rightId)!.article);

  if (firstDifferent !== null) {
    const leftArt = scoring.byId.get(firstDifferent.witness.leftId)!.article;
    const rightArt = scoring.byId.get(firstDifferent.witness.rightId)!.article;
    return {
      status: "completed",
      relation: "different_event",
      reasonCode: firstDifferent.result.reason_code,
      confidence: firstDifferent.result.confidence,
      leftQuotes: firstDifferent.result.left_quotes,
      rightQuotes: firstDifferent.result.right_quotes,
      sanitizedLeft: formatWitnessSource(leftArt),
      sanitizedRight: formatWitnessSource(rightArt),
      verifier,
      failingKeys,
    };
  }

  if (firstNonCompleted !== null) {
    return {
      status: firstNonCompleted,
      relation: null,
      reasonCode: null,
      confidence: null,
      leftQuotes: [],
      rightQuotes: [],
      sanitizedLeft: defaultLeft,
      sanitizedRight: defaultRight,
      verifier,
      failingKeys: [],
    };
  }

  if (firstInsufficient !== null) {
    const leftArt = scoring.byId.get(firstInsufficient.witness.leftId)!.article;
    const rightArt = scoring.byId.get(firstInsufficient.witness.rightId)!.article;
    return {
      status: "completed",
      relation: "insufficient_evidence",
      reasonCode: "insufficient_evidence",
      confidence: firstInsufficient.result.confidence,
      leftQuotes: firstInsufficient.result.left_quotes,
      rightQuotes: firstInsufficient.result.right_quotes,
      sanitizedLeft: formatWitnessSource(leftArt),
      sanitizedRight: formatWitnessSource(rightArt),
      verifier,
      failingKeys: [],
    };
  }

  const chosen = anchorSame!;
  const leftArt = scoring.byId.get(chosen.witness.leftId)!.article;
  const rightArt = scoring.byId.get(chosen.witness.rightId)!.article;
  return {
    status: "completed",
    relation: "same_event",
    reasonCode: "same_occurrence",
    confidence: minSameConfidence,
    leftQuotes: chosen.result.left_quotes,
    rightQuotes: chosen.result.right_quotes,
    sanitizedLeft: formatWitnessSource(leftArt),
    sanitizedRight: formatWitnessSource(rightArt),
    verifier,
    failingKeys: [],
  };
}

function readTitleUnits(scoring: StoryScoring, rawTitleVectors: ReadonlyMap<string, readonly number[]>): Map<string, Float64Array> {
  const units = new Map<string, Float64Array>();
  if (!scoring.recipe.policy.use_title_vectors) return units;
  let width: number | undefined;
  for (const id of scoring.vectors.keys()) {
    const raw = rawTitleVectors.get(id);
    if (!raw?.length) continue;
    const norm = storyNorm(raw);
    if (norm <= 0) continue;
    width ??= raw.length;
    if (raw.length === width) units.set(id, unitStoryVector(raw, norm));
  }
  return units;
}

function pickClusterStrongest(members: readonly string[], scoring: StoryScoring): Article {
  let best = scoring.byId.get(members[0]!)!.article;
  for (let idx = 1; idx < members.length; idx++) {
    const candidate = scoring.byId.get(members[idx]!)!.article;
    if (compareStoryStrength(candidate, best) < 0) best = candidate;
  }
  return best;
}

function isSameOutletMembers(members: readonly string[], scoring: StoryScoring): boolean {
  let shared: string | undefined;
  for (const id of members) {
    const raw = scoring.outletById.get(id);
    if (!raw) return false;
    const norm = publishedCasefold(raw).trim();
    if (shared === undefined) shared = norm;
    else if (shared !== norm) return false;
  }
  return shared !== undefined;
}

type GreyZoneCandidate = {
  leftMembers: string[];
  rightMembers: string[];
  anchorLeft: string;
  anchorRight: string;
  weakestLeft: string;
  weakestRight: string;
  score: number;
};

function canMergeGreyZoneGroups(
  leftMembers: readonly string[],
  rightMembers: readonly string[],
  scoring: StoryScoring,
  titleUnits: ReadonlyMap<string, Float64Array>,
  guards: ReturnType<typeof prepareStoryClusterGuards>,
  blockedPairs: ReadonlySet<string>,
): { ok: true; score: number; weakestLeft: string; weakestRight: string } | { ok: false } {
  const { policy, verification } = scoring.recipe;
  const combined = [...leftMembers, ...rightMembers];
  if (!combined.some(id => !scoring.earlierIds.has(id))) return { ok: false };

  const sameOutlet = isSameOutletMembers(combined, scoring);
  const minCandidateScore = sameOutlet
    ? Math.min(1, verification.candidate_floor + policy.same_outlet_floor_delta)
    : verification.candidate_floor;
  const minAllPairsCosine = Math.min(policy.min_all_pairs_cosine, verification.candidate_floor);

  let scoreSum = 0;
  let pairCount = 0;
  let weakestCosine = 1;
  let weakestLeft = leftMembers[0]!;
  let weakestRight = rightMembers[0]!;

  for (const one of leftMembers) {
    const oneTitle = titleUnits.get(one);
    const oneAnchors = guards.anchorsById.get(one);
    for (const other of rightMembers) {
      if (blockedPairs.has(unorderedPairKey(one, other))) return { ok: false };
      const terms = scoreStoryClusterPair(one, other, scoring, guards.hubness);
      if (!terms) return { ok: false };
      scoreSum += terms.score;
      pairCount++;
      if (!terms.headline) {
        if (terms.score < verification.candidate_floor || terms.cosine < minAllPairsCosine) {
          return { ok: false };
        }
        if (terms.cosine < weakestCosine) {
          weakestCosine = terms.cosine;
          weakestLeft = one;
          weakestRight = other;
        }
        const otherTitle = titleUnits.get(other);
        if (oneTitle && otherTitle) {
          const titleCos = storyDot(oneTitle, otherTitle);
          if (terms.score < policy.veto_full_ceiling && titleCos < policy.veto_title_below) {
            return { ok: false };
          }
          if (combined.length > 2 && titleCos < policy.min_all_title_pairs_cosine) {
            return { ok: false };
          }
        }
        if (oneAnchors) {
          const otherAnchors = guards.anchorsById.get(other);
          if (otherAnchors) {
            const conservative = Math.min(terms.cosine, terms.score);
            if (compareEventAnchors(oneAnchors, otherAnchors, conservative, policy).status === "veto") {
              return { ok: false };
            }
          }
        }
      }
    }
  }
  if (pairCount === 0) return { ok: false };
  const meanScore = scoreSum / pairCount;
  if (meanScore < minCandidateScore || meanScore >= policy.floor_min) return { ok: false };
  return { ok: true, score: meanScore, weakestLeft, weakestRight };
}

function collectGreyZoneCandidates(
  groups: readonly string[][],
  scoring: StoryScoring,
  titleUnits: ReadonlyMap<string, Float64Array>,
  guards: ReturnType<typeof prepareStoryClusterGuards>,
  blockedPairs: ReadonlySet<string>,
): GreyZoneCandidate[] {
  const allGroups: string[][] = [
    ...groups.map(group => [...group]),
  ];
  const groupedIds = new Set(groups.flat());
  for (const earlierId of [...scoring.earlierIds].sort()) {
    if (!groupedIds.has(earlierId)) allGroups.push([earlierId]);
  }

  const candidates: GreyZoneCandidate[] = [];
  for (let i = 0; i < allGroups.length; i++) {
    const leftMembers = allGroups[i]!;
    for (let j = i + 1; j < allGroups.length; j++) {
      const rightMembers = allGroups[j]!;
      const checked = canMergeGreyZoneGroups(leftMembers, rightMembers, scoring, titleUnits, guards, blockedPairs);
      if (!checked.ok) continue;
      const anchorLeft = pickClusterStrongest(leftMembers, scoring).item_id;
      const anchorRight = pickClusterStrongest(rightMembers, scoring).item_id;
      candidates.push({
        leftMembers,
        rightMembers,
        anchorLeft,
        anchorRight,
        weakestLeft: checked.weakestLeft,
        weakestRight: checked.weakestRight,
        score: checked.score,
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || (a.anchorLeft < b.anchorLeft ? -1 : a.anchorLeft > b.anchorLeft ? 1 : 0));
  return candidates;
}

export async function verifyAmbiguousJoins(input: {
  request: ArticleWindow;
  represented: RepresentedWindow;
  recipe: Recipe;
  deadline: number;
  verifier?: StoryPairVerifier | null;
  batchSize?: number;
}): Promise<{
  clusters: Cluster[];
  diagnostics: ClusterDiagnostics;
  decisions: StoryEventDecision[];
}> {
  const { request, represented, recipe, deadline } = input;
  const clusterStarted = performance.now();
  checkStoryClusterDeadline(deadline);
  const scoring = scoreStoryWindow(request, represented, recipe);
  checkStoryClusterDeadline(deadline);
  const initial = clusterStoryMembersWithTriggers(scoring, represented.titleVectors, deadline);
  checkStoryClusterDeadline(deadline);
  const baseClusterElapsedMs = Math.max(0, performance.now() - clusterStarted);

  const finalize = (
    groups: string[][],
    mergesByTrigger: ClusterDiagnostics["merges_by_trigger"],
    mergesVetoedByGuard: ClusterDiagnostics["merges_vetoed_by_guard"],
    stage2: {
      verifyElapsedMs: number;
      verifiedSameEvent: number;
      rejectedDifferentEvent: number;
      deferredStage2: number;
    },
    decisions: StoryEventDecision[],
    extraClusterMs = 0,
  ) => {
    const summarizeStarted = performance.now();
    const clusters = summarizeStoryClusters(groups, scoring);
    checkStoryClusterDeadline(deadline);
    const todayVectors = new Map(scoring.today.map(({ article }) => [
      article.item_id, scoring.vectors.get(article.item_id)!.unit,
    ]));
    const topology = measureClusterTopology(todayVectors, clusters.map(cluster => cluster.member_item_ids));
    checkStoryClusterDeadline(deadline);
    const postSummarizeMs = Math.max(0, performance.now() - summarizeStarted);
    return {
      clusters,
      diagnostics: {
        encode_elapsed_ms: represented.encodeElapsedMs ?? 0,
        cluster_elapsed_ms: baseClusterElapsedMs + extraClusterMs + postSummarizeMs,
        verify_elapsed_ms: stage2.verifyElapsedMs,
        vector_cache_hits: represented.vectorCacheHits ?? 0,
        vector_cache_misses: represented.vectorCacheMisses ?? 0,
        merges_by_trigger: mergesByTrigger,
        merges_vetoed_by_guard: mergesVetoedByGuard,
        merges_verified_same_event: stage2.verifiedSameEvent,
        merges_rejected_different_event: stage2.rejectedDifferentEvent,
        merges_deferred_stage2: stage2.deferredStage2,
        topology,
      },
      decisions,
    };
  };

  const { verification } = recipe;
  if (verification.mode === "off" || !input.verifier) {
    return finalize(
      initial.groups,
      initial.mergesByTrigger,
      initial.mergesVetoedByGuard,
      { verifyElapsedMs: 0, verifiedSameEvent: 0, rejectedDifferentEvent: 0, deferredStage2: 0 },
      [],
    );
  }

  const verifyCallable = input.verifier;
  const verifyStarted = performance.now();
  const verifyDeadline = Math.min(deadline, verifyStarted + verification.max_verify_ms);
  const batchSize = Math.max(1, input.batchSize ?? 64);
  const witnessCache = new Map<string, CachedWitnessOutcome>();
  let verifiedPairCallsUsed = 0;
  let verifierUnavailable = false;

  async function fetchWitnesses(needed: readonly CanonicalWitness[]): Promise<void> {
    if (verifierUnavailable) return;
    const uncached: CanonicalWitness[] = [];
    const queued = new Set<string>();
    for (const witness of needed) {
      if (!witnessCache.has(witness.key) && !queued.has(witness.key)) {
        queued.add(witness.key);
        uncached.push(witness);
      }
    }
    if (uncached.length === 0) return;

    for (let offset = 0; offset < uncached.length; offset += batchSize) {
      const slice = uncached.slice(offset, offset + batchSize);
      const remainingPairs = verification.max_verified_pairs - verifiedPairCallsUsed;
      const remainingMs = verifyDeadline - performance.now();
      if (remainingPairs <= 0 || remainingMs <= 0) {
        for (const witness of slice) {
          witnessCache.set(witness.key, {
            result: { status: "budget_exhausted", tokens_in: 0 },
            verifier: null,
          });
        }
        continue;
      }

      const payload: VerifyPairInput[] = slice.map(witness => {
        const left = scoring.byId.get(witness.leftId)!.article;
        const right = scoring.byId.get(witness.rightId)!.article;
        return {
          left_title: left.title.trim(),
          left_summary: selectVerifierLeadSummary(left.summary),
          right_title: right.title.trim(),
          right_summary: selectVerifierLeadSummary(right.summary),
        };
      });

      const batchOutcome = await verifyCallable(payload, {
        maxPairs: remainingPairs,
        maxMs: Math.max(1, Math.floor(remainingMs)),
      });
      if (batchOutcome.status === "unavailable") {
        verifierUnavailable = true;
        return;
      }
      for (let idx = 0; idx < slice.length; idx++) {
        const witness = slice[idx]!;
        const itemResult = batchOutcome.results[idx] ?? { status: "budget_exhausted" as const, tokens_in: 0 };
        if (itemResult.status === "unavailable") {
          verifierUnavailable = true;
          return;
        }
        if (itemResult.status === "completed") verifiedPairCallsUsed++;
        witnessCache.set(witness.key, {
          result: itemResult,
          verifier: batchOutcome.verifier,
        });
      }
    }
  }

  let verifiedSameEvent = 0;
  let rejectedDifferentEvent = 0;
  let deferredStage2 = 0;
  const decisions: StoryEventDecision[] = [];
  const blockedPairs = new Set<string>();

  // Wave 1: Audit ambiguous baseline joins in [floor_min, auto_accept_ceiling), lowest score first.
  const ambiguousBaselineSteps = initial.mergeTrace
    .filter(step => step.trigger !== "headline" && step.score < verification.auto_accept_ceiling)
    .sort((a, b) => a.score - b.score);

  const wave1Witnesses = ambiguousBaselineSteps.flatMap(step =>
    witnessList(step.anchorLeft, step.anchorRight, step.weakestLeft, step.weakestRight),
  );
  await fetchWitnesses(wave1Witnesses);
  if (verifierUnavailable) {
    return finalize(
      initial.groups,
      initial.mergesByTrigger,
      initial.mergesVetoedByGuard,
      {
        verifyElapsedMs: Math.max(0, performance.now() - verifyStarted),
        verifiedSameEvent: 0,
        rejectedDifferentEvent: 0,
        deferredStage2: 0,
      },
      [],
    );
  }

  for (const step of ambiguousBaselineSteps) {
    const witnesses = witnessList(step.anchorLeft, step.anchorRight, step.weakestLeft, step.weakestRight);
    const combined = combineWitnessOutcomes(witnesses, witnessCache, scoring);
    let finalDecision: StoryMergeAction = "merge";

    if (combined.status === "completed" && combined.relation === "different_event") {
      rejectedDifferentEvent++;
      if (verification.mode === "enforce") {
        finalDecision = "keep_separate";
        for (const key of combined.failingKeys) blockedPairs.add(key);
        blockedPairs.add(unorderedPairKey(step.anchorLeft, step.anchorRight));
      }
    } else if (combined.status === "completed" && combined.relation === "same_event") {
      verifiedSameEvent++;
    } else {
      deferredStage2++;
    }

    const decision = buildVerifiedStoryEventDecision({
      leftMemberIds: step.leftMembers,
      rightMemberIds: step.rightMembers,
      decisionStratum: stratumForMergeStep(step),
      baselineDecision: "merge",
      finalDecision,
      fallbackDecisionOnInvalidOutput: "merge",
      verificationStatus: combined.status,
      eventRelation: combined.relation,
      reasonCode: combined.reasonCode,
      confidence: combined.confidence,
      evidence: {
        left_quotes: combined.leftQuotes,
        right_quotes: combined.rightQuotes,
      },
      sanitizedLeft: combined.sanitizedLeft,
      sanitizedRight: combined.sanitizedRight,
      modelId: combined.verifier?.model_id ?? null,
      modelDigest: combined.verifier?.preset_sha256 ?? null,
    });
    if (decision.verification_status === "invalid_output" && combined.status === "completed") {
      // If quote validation downgraded a completed outcome, keep the baseline merge and tally deferral.
      if (combined.relation === "different_event") {
        rejectedDifferentEvent--;
        if (verification.mode === "enforce") {
          for (const key of combined.failingKeys) blockedPairs.delete(key);
          blockedPairs.delete(unorderedPairKey(step.anchorLeft, step.anchorRight));
        }
      } else if (combined.relation === "same_event") {
        verifiedSameEvent--;
      }
      deferredStage2++;
    }
    decisions.push(decision);
  }

  let activeGroups = initial.groups.map(group => [...group]);
  let activeMergesByTrigger = { ...initial.mergesByTrigger };
  let activeMergesVetoed = { ...initial.mergesVetoedByGuard };
  let extraClusterMs = 0;

  if (verification.mode === "enforce" && blockedPairs.size > 0) {
    const rerunStarted = performance.now();
    checkStoryClusterDeadline(deadline);
    const rerun = clusterStoryMembersWithTriggers(scoring, represented.titleVectors, deadline, { blockedPairs });
    extraClusterMs += Math.max(0, performance.now() - rerunStarted);
    activeGroups = rerun.groups.map(group => [...group]);
    activeMergesByTrigger = { ...rerun.mergesByTrigger };
    activeMergesVetoed = { ...rerun.mergesVetoedByGuard };
  }

  // Wave 2: Rescue guard-clean grey-zone candidates in [candidate_floor, floor_min), highest score first.
  const guards = prepareStoryClusterGuards(scoring);
  const titleUnits = readTitleUnits(scoring, represented.titleVectors);
  const greyZoneCandidates = collectGreyZoneCandidates(
    activeGroups,
    scoring,
    titleUnits,
    guards,
    blockedPairs,
  );

  const wave2Witnesses = greyZoneCandidates.flatMap(candidate =>
    witnessList(candidate.anchorLeft, candidate.anchorRight, candidate.weakestLeft, candidate.weakestRight),
  );
  await fetchWitnesses(wave2Witnesses);
  if (verifierUnavailable) {
    return finalize(
      activeGroups,
      activeMergesByTrigger,
      activeMergesVetoed,
      {
        verifyElapsedMs: Math.max(0, performance.now() - verifyStarted),
        verifiedSameEvent,
        rejectedDifferentEvent,
        deferredStage2,
      },
      decisions,
      extraClusterMs,
    );
  }

  // Track mutable cluster membership for Wave 2 enforce merges.
  const workingGroups: string[][] = activeGroups.map(group => [...group]);
  const groupedSet = new Set(workingGroups.flat());
  for (const earlierId of [...scoring.earlierIds].sort()) {
    if (!groupedSet.has(earlierId)) workingGroups.push([earlierId]);
  }
  const groupOfItem = new Map<string, number>();
  workingGroups.forEach((members, index) => {
    for (const id of members) groupOfItem.set(id, index);
  });

  for (const candidate of greyZoneCandidates) {
    const witnesses = witnessList(
      candidate.anchorLeft,
      candidate.anchorRight,
      candidate.weakestLeft,
      candidate.weakestRight,
    );
    const combined = combineWitnessOutcomes(witnesses, witnessCache, scoring);
    let finalDecision: StoryMergeAction = "keep_separate";

    if (combined.status === "completed" && combined.relation === "same_event") {
      if (verification.mode === "enforce") {
        const leftIdx = groupOfItem.get(candidate.anchorLeft);
        const rightIdx = groupOfItem.get(candidate.anchorRight);
        if (leftIdx !== undefined && rightIdx !== undefined && leftIdx !== rightIdx) {
          const currentLeft = workingGroups[leftIdx]!;
          const currentRight = workingGroups[rightIdx]!;
          const stillValid = canMergeGreyZoneGroups(
            currentLeft,
            currentRight,
            scoring,
            titleUnits,
            guards,
            blockedPairs,
          );
          if (stillValid.ok) {
            // Also verify current weakest cross-member pair if cluster grew during Wave 2.
            const extraWeakest = canonicalWitness(stillValid.weakestLeft, stillValid.weakestRight);
            await fetchWitnesses([extraWeakest]);
            const rechecked = combineWitnessOutcomes([...witnesses, extraWeakest], witnessCache, scoring);
            if (rechecked.status === "completed" && rechecked.relation === "same_event") {
              finalDecision = "merge";
              verifiedSameEvent++;
              const merged = [...currentLeft, ...currentRight];
              workingGroups[leftIdx] = merged;
              workingGroups[rightIdx] = [];
              for (const id of currentRight) groupOfItem.set(id, leftIdx);
              if (merged.length === 2) activeMergesByTrigger.singleton_cosine++;
              else activeMergesByTrigger.centroid_guard++;
            } else {
              deferredStage2++;
            }
          } else {
            deferredStage2++;
          }
        } else {
          verifiedSameEvent++;
        }
      } else {
        verifiedSameEvent++;
      }
    } else if (combined.status === "completed" && combined.relation === "different_event") {
      rejectedDifferentEvent++;
    } else {
      deferredStage2++;
      if (verification.mode === "enforce" && combined.status !== "completed") {
        finalDecision = "defer";
      }
    }

    const decision = buildVerifiedStoryEventDecision({
      leftMemberIds: candidate.leftMembers,
      rightMemberIds: candidate.rightMembers,
      decisionStratum: "grey_zone_candidate",
      baselineDecision: "keep_separate",
      finalDecision,
      fallbackDecisionOnInvalidOutput: verification.mode === "enforce" ? "defer" : "keep_separate",
      verificationStatus: combined.status,
      eventRelation: combined.relation,
      reasonCode: combined.reasonCode,
      confidence: combined.confidence,
      evidence: {
        left_quotes: combined.leftQuotes,
        right_quotes: combined.rightQuotes,
      },
      sanitizedLeft: combined.sanitizedLeft,
      sanitizedRight: combined.sanitizedRight,
      modelId: combined.verifier?.model_id ?? null,
      modelDigest: combined.verifier?.preset_sha256 ?? null,
    });
    decisions.push(decision);
  }

  const finalGroups = verification.mode === "enforce"
    ? workingGroups.filter(members => members.length > 0 && members.some(id => !scoring.earlierIds.has(id)))
    : activeGroups;
  const verifyElapsedMs = Math.max(0, performance.now() - verifyStarted);

  return finalize(
    finalGroups,
    activeMergesByTrigger,
    activeMergesVetoed,
    {
      verifyElapsedMs,
      verifiedSameEvent,
      rejectedDifferentEvent,
      deferredStage2,
    },
    decisions,
    extraClusterMs,
  );
}
