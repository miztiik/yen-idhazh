/** Why did one step of a compaction stop short, and from which period does the next wake start? */
import { stopFor } from "@idhazh/common-contracts";
import type { GardenerFault, StopReason } from "@idhazh/common-contracts";

// A step that did everything it had returns no stop at all. `fault` says why a fault stopped the step, which is
// `raised` or `manual-action` beside `failed`, and any other word beside `deferred`; it is null for a stop at the
// cap or the budget. `resume_from` is the day, month or year the next wake takes first, or the index folder.
export type Stop = Readonly<{ because: StopReason; resume_from: string; fault: GardenerFault | null }>;

/** The cap or the budget ended the step at this period, and a later wake starts there. */
export function stopAtCeiling(resumeFrom: string): Stop {
  return { because: "ceiling", resume_from: resumeFrom, fault: null };
}

/** The stop a fault's word names: a defect or a refusal only a person can settle fails, and any other fault defers. */
export function stopForFault(resumeFrom: string, fault: GardenerFault): Stop {
  return { because: stopFor(fault), resume_from: resumeFrom, fault };
}
