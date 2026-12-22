/** Does a later feed-health row replace the kept one as its run's one result for a feed? */
import { definitelyAfter, validRecordedInstant } from "@idhazh/common-contracts";
import type { FeedHealthRow } from "@idhazh/common-contracts";
import type { Preference } from "./settled-rows";

type Needed = Pick<FeedHealthRow, "outcome" | "items" | "checked_at">;

/** The address came back carrying entries: the one result that clears a streak, and the one that wins a repeat. */
const answered = ({ outcome, items }: Needed) => outcome === "ok" && items > 0;

/**
 * Port of `contracts.feed_health.supersedes`. A read that carried entries wins, whichever row is newer. Between two rows
 * that agree on that, the later `checked_at` wins only when the two recorded intervals do not overlap, so a tie leaves the
 * row already on record. Python re-parsed both rows from their text cells and kept the kept row, unannounced, when one
 * would not parse; a row that cannot be ordered says so in the verdict.
 */
export const preferAnsweredFeedHealth: Preference<Needed> = (later, kept) => {
  if (!validRecordedInstant(later.checked_at) || !validRecordedInstant(kept.checked_at)) {
    return { winner: "kept", unreadable: "checked_at is not a recorded instant" };
  }
  if (answered(later) !== answered(kept)) return { winner: answered(later) ? "later" : "kept" };
  return { winner: definitelyAfter(later.checked_at, kept.checked_at) ? "later" : "kept" };
};
