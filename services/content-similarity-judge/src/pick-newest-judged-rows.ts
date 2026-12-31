/** Which filed row is newest for each pair and day, among the pairs a run sampled? */
import { compareInvocations } from "@idhazh/common-contracts/similarity-judge/history";
import { SimilarityPairRowSchema, type SimilarityPairRow } from "@idhazh/common-contracts/similarity-judge/pair-row";
import type { DrawAttempt } from "@idhazh/common-contracts/similarity-judge/preparation";

export type FiledRow = DrawAttempt & { row: Record<string, unknown> };
export type NewestRow = { attempt: DrawAttempt; row: SimilarityPairRow };

/** A row with no sampling chance was never judged. */
export function pickNewestJudgedRows(rows: readonly FiledRow[]): NewestRow[] {
  const newest = new Map<string, NewestRow>();
  for (const { date, run_id, attempt, row: cells } of rows) {
    const row = SimilarityPairRowSchema.parse(cells);
    if (row.sampling_chance === null) continue;
    const key = `${date}/${row.pair_key}`, filed = { date, run_id, attempt };
    const held = newest.get(key);
    if (held === undefined || compareInvocations(held.attempt, filed) < 0) newest.set(key, { attempt: filed, row });
  }
  return [...newest.values()];
}
