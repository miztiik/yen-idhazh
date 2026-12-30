/** What is a pair's truth for the fold-line estimates: a person's ruling, the judges' one answer, or unknown? */
import type { Ruling } from "../declare-canary-report";
import type { PagePair, Truth, Verdict } from "./declare-report-page";
import { isDecided } from "./grade-reading";

export type LineTruth = Truth | "unknown";

const truthOf = (verdict: Verdict): LineTruth => verdict === "YES" ? "same" : "different";

/**
 * A ruling wins. A pair no judge has read takes the nightly answer, which counts only when both orders agree. A pair
 * the judges split on, or have not all answered, stays unknown: one judge must not settle its own disagreement.
 */
export function resolvePairTruth(
  ruling: Ruling | null, verdicts: readonly (Verdict | null)[], nightly: PagePair["nightly"],
): LineTruth {
  if (isDecided(ruling)) return ruling;
  const answered = verdicts.filter(verdict => verdict !== null);
  if (answered.length === 0) {
    const { verdict, verdict_swapped } = nightly;
    const agreed = verdict === verdict_swapped && verdict !== null && verdict !== "UNCLEAR";
    return agreed ? truthOf(verdict) : "unknown";
  }
  const unanimous = answered.length === verdicts.length && new Set(answered).size === 1;
  return unanimous ? truthOf(answered[0]!) : "unknown";
}
