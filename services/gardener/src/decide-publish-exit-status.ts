/** Which exit status does the append owner leave for the way a landing ended? */
import type { GardenerLandingWord } from "./declare-gardener-landing";
import type { PublishGardenerFingerprintsResult } from "./declare-publish-gardener-fingerprints";

// Total over the landing words, so a ninth word does not compile without an exit status. Evidence that landed, was already
// on main, or had nothing to land is a job that did its work. A delivery that refused the files as unsafe is a refusal and
// ends as one, 2. Every other ending left the evidence off main, which is a job to run again, 1. This is the Python
// appender's `exit_code`.
const EXIT_STATUS = {
  landed: 0,
  "already-on-main": 0,
  "no-changes": 0,
  "integrity-refused": 2,
  stale: 1,
  lost: 1,
  refused: 1,
  "preparation-failure": 1,
} as const satisfies Record<GardenerLandingWord, 0 | 1 | 2>;

export function decidePublishExitStatus(reply: Pick<PublishGardenerFingerprintsResult, "landing">): 0 | 1 | 2 {
  return EXIT_STATUS[reply.landing];
}
