/** What does an item-health month fold to: one summary row for each UTC day and pipeline stage? */
import { ItemHealthSummaryRowSchema } from "@idhazh/common-contracts";
import type { ItemHealthSummaryRow } from "@idhazh/common-contracts";
import { ItemHealthOutcomeSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import type { ItemHealthRow } from "@idhazh/common-contracts/schemas/item-health-row";

// The fold changes the grain and never the answer. Counts are of rows as the ledger settled them, with no further
// deduplication: a run that executed twice under one run id leaves two rows for one item when they are two work
// units, and a deduplication taken at fold time can never be undone. Each row is counted into its group and let go,
// so a month costs the running totals of its groups and never its rows: the widest rows in the repository, up to
// fifteen thousand of them a month, are never held twice.

/** The cells of a row the fold reads, and no others. */
export type FoldedRow = Pick<ItemHealthRow, "date" | "stage" | "outcome" | "fetch_ms" | "extract_ms" | "summarize_ms">;

// The summary row names its two quantiles in its own columns, `p50_ms` and `p90_ms`: they are what those columns mean.
const MEDIAN = 0.5;
const NINETIETH = 0.9;

// The funnel a reader reads down is the order the summary row declares its stages in; a stage never sorts by its spelling.
const STAGE_ORDER: readonly string[] = ItemHealthSummaryRowSchema.shape.stage.options;
const OK = ItemHealthOutcomeSchema.enum.ok;

type Group = { items: number; failed: number; elapsed: number[] };

const byName = ([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number => (left < right ? -1 : left > right ? 1 : 0);
const byPlaceInThePipeline = ([left]: readonly [string, unknown], [right]: readonly [string, unknown]): number =>
  STAGE_ORDER.indexOf(left) - STAGE_ORDER.indexOf(right);
const sumOf = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/**
 * The nearest-rank percentile of an ascending, non-empty list: the value at rank `ceil(quantile * n)`. Nearest rank
 * and never interpolation, because the answer has to be a millisecond count some item really took, which a reader
 * can check against a full-grain row; an interpolated one is a number no item produced.
 */
export function percentileOf(ascending: readonly number[], quantile: number): number {
  const value = ascending[Math.max(1, Math.ceil(quantile * ascending.length)) - 1];
  if (value === undefined) throw new RangeError("a percentile needs at least one value");
  return value;
}

/**
 * What one item spent in the pipeline, or nothing when it was never timed. The clocks of the three stages are added
 * rather than taken from the row's terminal stage: an item that reached `publish` was fetched, extracted and
 * summarised, and the figure a reader wants is what the whole item cost. An item that stopped at `fetch` has the one
 * clock, and adding it to nothing gives that clock back.
 */
function elapsedOf(row: FoldedRow): number | null {
  const timed = [row.fetch_ms, row.extract_ms, row.summarize_ms].filter(value => value !== null);
  return timed.length === 0 ? null : sumOf(timed);
}

function summaryOf(date: string, stage: string, group: Group): ItemHealthSummaryRow {
  const elapsed = group.elapsed.toSorted((left, right) => left - right);
  const timed = elapsed.length > 0;
  return ItemHealthSummaryRowSchema.parse({
    date,
    stage,
    items: group.items,
    failed: group.failed,
    timed: elapsed.length,
    p50_ms: timed ? percentileOf(elapsed, MEDIAN) : null,
    p90_ms: timed ? percentileOf(elapsed, NINETIETH) : null,
    max_ms: elapsed.at(-1) ?? null,
    sum_ms: timed ? sumOf(elapsed) : null,
  });
}

export type ItemHealthFold = Readonly<{
  /** Counts one settled row into its group. Nothing of the row is kept but its counts and its clocks. */
  add(row: FoldedRow): void;
  /** One row for each day and stage the rows named, by day and then by the stage's place in the pipeline. */
  finish(): ItemHealthSummaryRow[];
}>;

export function createItemHealthFold(): ItemHealthFold {
  const days = new Map<string, Map<string, Group>>();
  return {
    add(row) {
      let stages = days.get(row.date);
      if (stages === undefined) days.set(row.date, stages = new Map());
      let group = stages.get(row.stage);
      if (group === undefined) stages.set(row.stage, group = { items: 0, failed: 0, elapsed: [] });
      group.items += 1;
      if (row.outcome !== OK) group.failed += 1;
      const spent = elapsedOf(row);
      if (spent !== null) group.elapsed.push(spent);
    },
    finish() {
      const folded: ItemHealthSummaryRow[] = [];
      for (const [date, stages] of [...days].sort(byName)) {
        for (const [stage, group] of [...stages].sort(byPlaceInThePipeline)) folded.push(summaryOf(date, stage, group));
      }
      return folded;
    },
  };
}
