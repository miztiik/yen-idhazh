/** From where a step starts, how many periods may it take: those ready, inside the operator's bounds, up to the cap, and where does the next wake resume? */
import type { StartReason, StepChoice } from "@idhazh/common-contracts";

export type SpanInput = Readonly<{
  start: string;
  // Why the step starts at `start`; said unchanged when the operator's range does not decide it.
  why: StartReason;
  // The newest period the step may take on this wake, or null when it may take none.
  ready: string | null;
  // The operator range's first and last period at the step's grain. A pair that runs backward holds no whole period.
  bounds: readonly [string, string] | null;
  // The most periods one step takes.
  cap: number;
  // The period `count` periods after another of the step's grain.
  after: (period: string, count: number) => string;
}>;

const choice = (start: StartReason, rest: Partial<Omit<StepChoice, "start">> = {}): StepChoice => ({
  start, first: null, last: null, stopped_because: null, resume_from: null, ...rest,
});

/**
 * The periods one step may take from `start`. A range that ends before `start` or holds no whole period leaves
 * nothing to take and refuses nothing. A range that starts after `start` while `start` is ready is refused at
 * `start`, so the person widens the range rather than finding the period left open. Otherwise the span runs to
 * the earlier of what is ready and the range's end, cut at the cap, and the period after the cap is where the next
 * wake resumes. The span is the most a step takes, never a promise: sizes are not known here.
 */
export function spanPeriods(input: SpanInput): StepChoice {
  const { start, why, ready, bounds, cap, after } = input;
  let end = ready;
  if (bounds !== null) {
    const [first, last] = bounds;
    if (first > last || start > last) return choice("operator-range");
    if (start < first) {
      if (ready !== null && start <= ready) return choice("operator-range", { stopped_because: "deferred", resume_from: start });
      return choice("operator-range");
    }
    end = ready === null ? null : ready < last ? ready : last;
  }
  if (end === null || end < start) return choice(why);
  const capped = after(start, cap - 1);
  if (capped < end) {
    return choice(why, { first: start, last: capped, stopped_because: "ceiling", resume_from: after(capped, 1) });
  }
  return choice(why, { first: start, last: end });
}
