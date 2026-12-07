/** Turn a fitted gap and consecutive evidence into a held or limited threshold move. */
import type { ThresholdBound, ThresholdSide } from "./declare-similarity-threshold-row";
import type { ReviewThresholdKnobs } from "./read-similarity-preparation-settings";

type Previous = Pick<ThresholdBound, "gap" | "nights_beyond_ignore_range">;
type Move = Pick<ThresholdBound, "estimate" | "gap" | "nights_beyond_ignore_range" | "move" | "move_limited_by" | "held_because" | "threshold_after">;

export function decideThresholdMove(side: ThresholdSide, before: number, estimate: number | null, pairs: number,
  previous: Previous | null, nearestOther: number, rules: ReviewThresholdKnobs): Move {
  const gap = estimate === null ? null : estimate - before;
  const nights = gap === null || Math.abs(gap) <= rules.ignore_range ? 0
    : previous !== null && previous.gap !== null && previous.nights_beyond_ignore_range >= 1 && (previous.gap > 0) === (gap > 0)
      ? previous.nights_beyond_ignore_range + 1 : 1;
  const held = pairs < rules.minimum_usable_pairs ? "not_enough_evidence"
    : gap === null ? "fit_failed"
    : Math.abs(gap) <= rules.ignore_range ? "within_ignore_range"
    : nights < rules.nights_running_required ? "waiting_for_second_night" : "none";
  const base = { estimate, gap, nights_beyond_ignore_range: nights, held_because: held } as const;
  if (held !== "none" || gap === null) return { ...base, move: 0, move_limited_by: "none", threshold_after: before };
  const outward = side === "lower" ? gap < 0 : gap > 0;
  const [step, stepLimit] = Math.abs(gap) > rules.far_gap ? [rules.far_gap_step, "far_gap_step"] as const
    : outward ? [rules.widening_step, "widening_step"] as const : [rules.narrowing_step, "narrowing_step"] as const;
  let after = before + gap;
  let limit: Move["move_limited_by"] = "none";
  if (Math.abs(gap) > step) {
    after = before + Math.sign(gap) * step;
    limit = stepLimit;
  }
  if (gap < 0) {
    const floor = Math.min(before, side === "lower" ? rules.lowest_lower_threshold : nearestOther + rules.smallest_gap);
    if (after < floor) {
      after = floor;
      limit = side === "lower" ? "lowest_allowed" : "smallest_gap";
    }
  } else {
    const ceiling = Math.max(before, side === "lower" ? nearestOther - rules.smallest_gap : rules.highest_upper_threshold);
    if (after > ceiling) {
      after = ceiling;
      limit = side === "lower" ? "smallest_gap" : "highest_allowed";
    }
  }
  return { ...base, move: after - before, move_limited_by: limit, threshold_after: after };
}
