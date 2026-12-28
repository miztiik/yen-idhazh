/** Which merges and splits of events and topics did the view's days decide, by name? */
import type { ViewChange } from "@idhazh/common-contracts/schemas/topic-tree-view";
import type { ViewFacts } from "./declare-view-facts";
import { clipText, UNNAMED_EVENT, type ViewNames } from "./name-view-records";

const REASON_CHARS = 300;
const NAMED_IDS = 100;

/** The UTC day a change was decided, or the last view day for a run that crossed midnight. */
export function dayOfChange(decidedAt: string, days: readonly string[]): string {
  const day = decidedAt.slice(0, 10);
  return day > days.at(-1)! ? days.at(-1)! : day;
}

export function draftViewChanges(facts: ViewFacts, names: ViewNames, days: readonly string[]): ViewChange[] {
  return facts.changes.flatMap(change => {
    const { op, level, from_ids, to_ids } = change;
    if ((op !== "merge" && op !== "split") || (level !== "event" && level !== "topic")) return [];
    const day = dayOfChange(change.decided_at, days);
    if (day < days[0]! || from_ids.length === 0 || to_ids.length === 0) return [];
    const name = level === "event" ? names.event : names.topic;
    const named = (ids: readonly string[]) => ids.slice(0, NAMED_IDS).map(id => ({ id, name: name(id) }));
    const from = named(from_ids);
    // An event emptied by a story cluster move that no view ever listed leaves nothing a reader could know.
    if (op === "merge" && level === "event" && from.every(one => one.name === UNNAMED_EVENT)) return [];
    return [{
      change_id: change.change_id, op, level, day, from, into: named(to_ids),
      reason: clipText(change.reason, REASON_CHARS),
    }];
  }).sort((a, b) => b.day.localeCompare(a.day) || a.change_id.localeCompare(b.change_id));
}
