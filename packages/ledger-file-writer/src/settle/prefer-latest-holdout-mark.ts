/** Does a later hand mark of a pair of addresses replace the kept mark? */
import type { Preference } from "./settled-rows";

type Needed = Readonly<{ marked_on: string }>;

/**
 * The newer mark wins: a later `marked_on`, or the same day filed later, because a person marks a pair again to correct
 * the first mark. Both cells are `YYYY-MM-DD` UTC days, so text order is day order.
 */
export const preferLatestHoldoutMark: Preference<Needed> = (later, kept) =>
  ({ winner: later.marked_on >= kept.marked_on ? "later" : "kept" });
