/** How likely does the fitted scorer say a story cluster belongs to each candidate event, and which does it join? */
import type { JoinFeatures, JoinScorer } from "./declare-join-scorer";

export function scoreEventJoin(scorer: JoinScorer, features: JoinFeatures): number {
  const score = scorer.features.reduce((sum, name, index) =>
    sum + scorer.weights[index]! * (features[name] - scorer.means[index]!) / scorer.scales[index]!, scorer.intercept);
  return 1 / (1 + Math.exp(-score));
}

export type ScoredCandidate = { event_id: string; probability: number };

/** The likeliest first; the joined event is the first, when its probability reaches the cut. */
export function rankScoredCandidates<Candidate extends ScoredCandidate>(
  candidates: readonly Candidate[], cut: number,
): { ranked: Candidate[]; joined: Candidate | null } {
  const ranked = [...candidates]
    .sort((a, b) => b.probability - a.probability || a.event_id.localeCompare(b.event_id));
  const best = ranked[0];
  return { ranked, joined: best !== undefined && best.probability >= cut ? best : null };
}
