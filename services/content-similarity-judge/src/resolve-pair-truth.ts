/** Is a pair the same event, and does that come from a person, the compared judges or the nightly judge? */
import type { JudgedReading } from "../../cluster-stories/src/declare-line-replay";
import type { z } from "zod";
import { isDecided, type Ruling } from "./declare-canary-report";
import type { Verdict } from "./read-canary-answers";

export type Truth = "same" | "different" | "unknown";
export type TruthSource = "ruling" | "judges" | "nightly";
export type NightlyReading = Pick<z.infer<typeof JudgedReading>, "verdict" | "verdict_swapped">;

const truthOf = (verdict: Verdict): Truth => verdict === "YES" ? "same" : "different";

/**
 * A ruling wins. A pair no judge has read takes the nightly answer, which counts only when both orders agree. A pair
 * the judges split on, or have not all answered, stays unknown: one judge must not settle its own disagreement.
 */
export function resolvePairTruth(
  ruling: Ruling | null, verdicts: readonly (Verdict | null)[], nightly: NightlyReading,
): { truth: Truth; source: TruthSource } {
  if (isDecided(ruling)) return { truth: ruling, source: "ruling" };
  const answered = verdicts.filter(verdict => verdict !== null);
  if (answered.length === 0) {
    const { verdict, verdict_swapped } = nightly;
    const agreed = verdict === verdict_swapped && verdict !== null && verdict !== "UNCLEAR";
    return { truth: agreed ? truthOf(verdict) : "unknown", source: "nightly" };
  }
  const unanimous = answered.length === verdicts.length && new Set(answered).size === 1;
  return { truth: unanimous ? truthOf(answered[0]!) : "unknown", source: "judges" };
}
