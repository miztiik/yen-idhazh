/** How does data-delivery's result for a landing become the Gardener's own words, under the proof the landing must keep? */
import { RelPathSchema } from "@idhazh/common-contracts";
import type { MainDeliveryResult } from "@idhazh/data-delivery";
import { GardenerLandingError, GardenerLandingSchema, MAX_LANDING_PATHS_NAMED } from "./declare-gardener-landing";
import type { GardenerLanding, GardenerLandingWord } from "./declare-gardener-landing";

// One word for each status the library ends with. The table has to hold exactly the library's statuses: a ninth
// status is a key missing here, and `satisfies` makes that a compile error and not a reply with no word for it.
const WORD_OF_STATUS = {
  landed: "landed",
  "already-on-main": "already-on-main",
  "no-changes": "no-changes",
  stale: "stale",
  lost: "lost",
  "integrity-refused": "integrity-refused",
  refused: "refused",
  "preparation-failure": "preparation-failure",
} as const satisfies Record<MainDeliveryResult["status"], GardenerLandingWord>;

/**
 * The landing the Gardener reports for a result of `landCompletedMainBatch`. The library's free text (`detail`) and its
 * `prepared` flag are dropped, and at most the first 20 paths it named are kept beside how many there were. The library
 * checks its proof only in its own command line, so the proof rule is held here: a result that breaks it is a defect and
 * is raised, and so is a named path outside the repository path grammar, which would otherwise reach a reply.
 */
export function translateDeliveryResult(result: MainDeliveryResult): GardenerLanding {
  const named = result.refusal_paths.slice(0, MAX_LANDING_PATHS_NAMED);
  if (!named.every(path => RelPathSchema.safeParse(path).success)) throw new GardenerLandingError("path-outside-grammar");
  const landing = GardenerLandingSchema.safeParse({
    outcome: WORD_OF_STATUS[result.status],
    candidate: result.candidate,
    base: result.base,
    observed_tip: result.observed_tip,
    push_count: result.push_count,
    refusal_paths: named,
    refusal_count: result.refusal_paths.length,
  });
  if (!landing.success) throw new GardenerLandingError("result-breaks-contract");
  return landing.data;
}
