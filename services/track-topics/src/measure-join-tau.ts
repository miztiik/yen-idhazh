/** How long does one event's rhythm take to fade when the run has not measured it, such as a new or dormant one? */
import type { TopicTree, TreeEvent } from "./declare-topic-tree";
import { measureEventActivity, type FadingSettings } from "./measure-event-activity";

/** The event's own gaps alone, with no tree to lean on; an event without any fades as a new one does. */
export function measureOwnTauDays(tree: TopicTree, event: TreeEvent, settings: FadingSettings): number {
  // Its rhythm does not depend on the clock, so any instant will do.
  return measureEventActivity({ ...tree, events: new Map([[event.id, event]]) }, 0, settings).get(event.id)!.tau_days;
}
