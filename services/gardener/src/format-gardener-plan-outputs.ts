/** How does a Gardener plan read as the workflow's four step-output lines and as one line of JSON? */
import type { GardenerPlan } from "@idhazh/common-contracts";

// Compact, with every object's keys in sorted order at any depth, so one plan is always one text. A task
// name is a slug, so the text is ASCII.
function writeOneLine(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return entry;
    return Object.fromEntries(Object.entries(entry).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
  });
}

/** The whole plan on one line. */
export function formatGardenerPlanPayload(plan: GardenerPlan): string {
  return writeOneLine(plan);
}

/**
 * The step outputs the workflow gates history on and fans out its shards from. The key names are wire
 * format: the workflow reads them by name, and `matrix` through `fromJSON`.
 */
export function formatGardenerPlanOutputs(plan: GardenerPlan, historyAllowed: boolean): readonly string[] {
  return [
    `any_active_task=${String(plan.any_active_task)}`,
    `shard_count=${plan.shard_count}`,
    `matrix=${writeOneLine(plan.matrix)}`,
    `history_allowed=${String(historyAllowed)}`,
  ];
}
