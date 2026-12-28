/** Which lifecycle state does each hot event move to, given how active and how silent it is? */
import { canonicalSimilarityJson } from "@idhazh/common-contracts/similarity-judge/canonical-json";
import { createHash } from "node:crypto";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";
import type { TreeSettings } from "./declare-tree-settings";
import type { EventActivity } from "./measure-event-activity";

export type EventState = NonNullable<TreeEvent["state"]>;

export type StateSettings = Pick<TreeSettings,
  "active_enter" | "active_exit" | "dormant_below" | "dormant_after_days" | "dormant_after_taus">;

/** A retirement's change names the rule that decided it. */
export function nameLifecycleRule(settings: StateSettings): string {
  const { active_enter, active_exit, dormant_below, dormant_after_days, dormant_after_taus } = settings;
  const rule = { active_enter, active_exit, dormant_below, dormant_after_days, dormant_after_taus };
  return `life-${createHash("sha256").update(canonicalSimilarityJson(rule, false)).digest("hex").slice(0, 12)}`;
}

/**
 * Entering and leaving active take different thresholds, so activity near one does not flip the state back and forth.
 * Dormant needs low activity and a long silence; `held` keeps an event the run still shows.
 */
export function nextEventState(
  previous: TreeEvent["state"], measure: EventActivity, settings: StateSettings, held = false,
): EventState {
  const silence = Math.max(settings.dormant_after_days, settings.dormant_after_taus * measure.tau_days);
  if (!held && measure.activity < settings.dormant_below && measure.silence_days > silence) return "dormant";
  if (previous === "active") return measure.activity < settings.active_exit ? "fading" : "active";
  if (measure.activity >= settings.active_enter) return "active";
  return previous === "fading" ? "fading" : "emerging";
}

/** An event with a story in the run's window stays hot, so a run never retires what it shows. */
export function setEventStates(
  tree: TopicTree, activity: ReadonlyMap<string, EventActivity>, windowFrom: string, settings: StateSettings,
): void {
  for (const event of tree.events.values()) {
    const measure = activity.get(event.id)!;
    const shown = measure.last_day !== null && measure.last_day >= windowFrom;
    event.state = nextEventState(event.state, measure, settings, shown);
  }
}
