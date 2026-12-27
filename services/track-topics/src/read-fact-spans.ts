/** Which places and action days do a set of stories' facts state? */
import { isBroadBackdropName } from "../../cluster-stories/src/extract-event-anchors";
import { mergeNames, type Name } from "./count-shared-names";
import type { StoredStoryFacts } from "./declare-stored-facts";
import { normalizeName } from "./list-story-names";
import type { Period } from "./measure-join-features";

export function listFactPlaces(facts: readonly (StoredStoryFacts | null)[]): Name[] {
  const places = facts.flatMap(one => one?.where ?? [])
    .map(normalizeName).filter(place => place !== "" && !isBroadBackdropName(place));
  return mergeNames(places.map(place => [place]));
}

/** The first and last day any of the actions fell on; null when none states one. */
export function spanActionDays(
  facts: readonly (StoredStoryFacts | null)[], keep: (one: StoredStoryFacts) => boolean = () => true,
): Period | null {
  const periods = facts.flatMap(one => one === null || one.when_from === null || one.when_to === null || !keep(one)
    ? [] : [{ from: one.when_from, to: one.when_to }]);
  if (periods.length === 0) return null;
  return { from: periods.map(one => one.from).sort()[0]!, to: periods.map(one => one.to).sort().at(-1)! };
}

/** An action that happened, so its days can order two story clusters. */
export const actionHappened = (one: StoredStoryFacts) => one.negated !== true && one.planned !== true;
