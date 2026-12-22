/** Does a later story-grouping observation of a day replace the kept one? */
import { holdSameCells } from "./hold-same-cells";
import { SettleRefused } from "./settle-refused";
import type { Preference } from "./settled-rows";

type Needed = Readonly<{ date: string; observation_revision: number }>;

/**
 * The newest accepted observation wins, not the newest workflow attempt. Two different rows at one revision are two
 * accounts of one observation, and neither can be dropped, so the settlement refuses.
 */
export const preferNewestStoryGrouping: Preference<Needed> = (later, kept) => {
  if (later.observation_revision === kept.observation_revision && !holdSameCells(later, kept)) {
    throw new SettleRefused("conflicting-observations", "story-grouping", [
      `date ${later.date}`, `revision ${later.observation_revision}`,
    ]);
  }
  return { winner: later.observation_revision > kept.observation_revision ? "later" : "kept" };
};
