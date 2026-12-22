/** Which closed words name the check that refused a shard's commit before git was asked, or a landing git refused? */
import { z } from "zod";

// Each word is a refusal the Python publisher said as a sentence, with the sentence removed: a word of this list and the
// path it names say what refused the shard, and no text of a path or of git's reply goes with them. The shard report's
// own list of check words holds these five beside the words of the checks the runner makes.
export const LANDING_CHECK_IDS = [
  // The checkout is not at the commit the shard ran on, so the baselines the commit is built against are not the ones its tasks read.
  "not-on-revision",
  // A task deleted a file the commit listing never held, so it decided from something other than the commit.
  "deletion-unlisted",
  // A write or a deletion lies outside the folders the tasks' declarations permit it, whatever a task handed back.
  "path-outside-claims",
  // A write or a deletion names a folder, which would stand for every file inside it.
  "operation-is-folder",
  // Anything else a landing refuses: a path no delivery can carry, a file that is not the plain file it claims to be, or what the delivery itself refused.
  "landing-integrity",
] as const;
export const LandingCheckIdSchema = z.enum(LANDING_CHECK_IDS);
export type LandingCheckId = z.infer<typeof LandingCheckIdSchema>;

// A landing check names no task, because it checks the shard's whole commit; the report's check has a place for one.
export type LandingCheck = Readonly<{ id: LandingCheckId; task: null; path: string | null }>;

/** The check that refused the commit: its word, and the first path it names when it names one. */
export function refuseLanding(id: LandingCheckId, path: string | null = null): LandingCheck {
  return { id, task: null, path };
}
