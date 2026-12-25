/** Which stop ends a compaction pass: a defect first, then a cause outside the code, then a budget? */
import type { Stop } from "./declare-compaction-stop";

// A defect or a refusal only a person can settle fails the pass; a cause outside the code, such as a range that
// starts late, waits for another wake and keeps the job green; a budget ends the pass for a later wake to resume.
const PRIORITY = ["failed", "deferred", "ceiling"] as const;

/** The first `failed` stop in step order, else the first `deferred`, else the first `ceiling`; none when the pass ran out. */
export function pickPassStop(stops: readonly Stop[]): Stop | null {
  for (const because of PRIORITY) {
    const held = stops.find(stop => stop.because === because);
    if (held !== undefined) return held;
  }
  return null;
}
