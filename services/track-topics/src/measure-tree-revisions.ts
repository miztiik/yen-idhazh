/** How many merges and splits did one run apply, as metric values? */
import type { MetricValue } from "./build-metric-rows";
import type { TreeRevision } from "./declare-tree-stage-contracts";

/** A count is a value over one, so a run that applied none still records zero. */
export function listRevisionValues(revisions: readonly TreeRevision[]): MetricValue[] {
  const count = (metric_id: string, held: readonly TreeRevision[]) =>
    ({ metric_id, numerator: held.length, denominator: 1 });
  return [
    count("event_merges", revisions.filter(revision => revision.kind === "merge")),
    count("event_splits", revisions.filter(revision => revision.kind === "split")),
    count("event_merge_reversals", revisions.filter(revision => revision.reverses_merge)),
  ];
}
