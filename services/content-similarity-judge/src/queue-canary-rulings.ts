/** Which pairs does a person rule on, in what order, so that any first part of the queue covers every group? */
import type { CanaryReportSettings } from "./declare-canary-report";
import type { Verdict } from "./read-canary-answers";
import { shaText } from "./similarity-digests";

export const QUEUE_GROUPS = ["current_against_rest", "other_split", "unanimous_against_fold", "unanimous_other"] as const;
export type QueueGroup = (typeof QUEUE_GROUPS)[number];
export type QueueCandidate = {
  key: string; current: Verdict | null; others: readonly (Verdict | null)[]; folds_today: boolean;
};

/** Only a pair every judge answered belongs to a group. */
function groupOf({ current, others, folds_today }: QueueCandidate, dissentMin: number): QueueGroup | null {
  if (current === null || others.some(verdict => verdict === null)) return null;
  const against = others.filter(verdict => verdict !== current).length;
  if (against >= dissentMin) return "current_against_rest";
  if (against > 0) return "other_split";
  return folds_today === (current === "YES") ? "unanimous_other" : "unanimous_against_fold";
}

/** Each group's pairs are picked by key hash up to its cap; a pair's turn is its place within that cap. */
export function queueRulings(
  pairs: readonly QueueCandidate[], queue: CanaryReportSettings["queue"],
): { key: string; group: QueueGroup }[] {
  return QUEUE_GROUPS.flatMap((group, order) => pairs
    .filter(pair => groupOf(pair, queue.dissent_min) === group)
    .map(({ key }) => ({ key, rank: shaText(`ruling-queue:${key}`) }))
    .sort((a, b) => a.rank < b.rank ? -1 : 1)
    .slice(0, queue[group])
    .map(({ key }, index) => ({ key, group, order, turn: index / queue[group] })))
    .sort((a, b) => a.turn - b.turn || a.order - b.order)
    .map(({ key, group }) => ({ key, group }));
}
