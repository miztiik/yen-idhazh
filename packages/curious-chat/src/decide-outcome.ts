/** What does the reader get for this turn? */
import type { CheckedSentence, Evidence, Outcome } from "./declare-turn-trace";

/** Only claims a story supports are shown; with none, the closest reports are. */
export function decideOutcome(
  sentences: readonly CheckedSentence[],
): { outcome: Outcome; shown: CheckedSentence[]; leftOut: number } {
  const claims = sentences.filter(sentence => sentence.claim);
  const shown = claims.filter(sentence => sentence.verdict === "supported");
  return { outcome: shown.length > 0 ? "answered" : "related", shown, leftOut: claims.length - shown.length };
}

/** The evidence closest to the question, quoted where no written answer passed the check. */
export function quoteEvidence(evidence: readonly Evidence[], max: number): Evidence[] {
  return [...evidence].sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, max);
}
