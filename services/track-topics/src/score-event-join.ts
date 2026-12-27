/** How likely does the fitted scorer say a story cluster belongs to each candidate event, and which does it join? */
import type { JoinFeatures, JoinScorer } from "./declare-join-scorer";

export function scoreEventJoin(scorer: JoinScorer, features: JoinFeatures): number {
  const score = scorer.features.reduce((sum, name, index) =>
    sum + scorer.weights[index]! * (features[name] - scorer.means[index]!) / scorer.scales[index]!, scorer.intercept);
  return 1 / (1 + Math.exp(-score));
}

export type ScoredCandidate = { event_id: string; probability: number; founder_similarity: number };

/** What a candidate must reach for the scorer to join it: the drift guard of the founder floor, then the cut. */
export type JoinBar = { founder_floor: number; cut: number };

export const clearsJoinBar = (candidate: Pick<ScoredCandidate, "probability" | "founder_similarity">, bar: JoinBar) =>
  candidate.founder_similarity >= bar.founder_floor && candidate.probability >= bar.cut;

/** The likeliest first; the joined event is the likeliest that clears the bar. */
export function rankScoredCandidates<Candidate extends ScoredCandidate>(
  candidates: readonly Candidate[], bar: JoinBar,
): { ranked: Candidate[]; joined: Candidate | null } {
  const ranked = [...candidates]
    .sort((a, b) => b.probability - a.probability || a.event_id.localeCompare(b.event_id));
  return { ranked, joined: ranked.find(candidate => clearsJoinBar(candidate, bar)) ?? null };
}
