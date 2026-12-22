/** Match exact returned pairs to their drawn slices before weighting or measuring them. */
import { SimilarityPairRowSchema, type SimilarityPairRow } from "./declare-similarity-pair-row";

export class DrawMismatch extends Error {}
type Slice = Pick<SimilarityPairRow, "slice_low" | "slice_high" | "bucket">;
export const sliceKey = (row: Slice) => JSON.stringify([row.slice_low, row.slice_high, row.bucket]);
const sameSize = (a: SimilarityPairRow, b: SimilarityPairRow) => a.slice_pairs_available === b.slice_pairs_available
  && a.slice_pairs_judged === b.slice_pairs_judged;

export function indexPairs(rows: readonly SimilarityPairRow[], date: string, runId: string, source: string) {
  const index = new Map<string, SimilarityPairRow>();
  for (const row of rows) {
    if (row.date !== date || row.run_id !== runId) throw new DrawMismatch(`${source}_identity`);
    if (index.has(row.pair_key)) throw new DrawMismatch(`${source}_duplicate_key`);
    index.set(row.pair_key, row);
  }
  return index;
}

export function drawSliceCounts(rows: Iterable<SimilarityPairRow>) {
  const declarations = new Map<string, { row: SimilarityPairRow; count: number }>();
  for (const row of rows) {
    const key = sliceKey(row);
    const held = declarations.get(key) ?? { row, count: 0 };
    if (!sameSize(held.row, row)) throw new DrawMismatch("draw_slice_count_conflict");
    held.count++;
    declarations.set(key, held);
  }
  if ([...declarations.values()].some(({ row, count }) => count !== row.slice_pairs_judged)) {
    throw new DrawMismatch("draw_slice_size");
  }
  return declarations;
}

export function* matchedReturns(drawn: Map<string, SimilarityPairRow>, rows: readonly SimilarityPairRow[], date: string, runId: string) {
  for (const [key, row] of indexPairs(rows, date, runId, "filed")) {
    const original = drawn.get(key);
    if (original === undefined) throw new DrawMismatch("filed_key_missing_from_draw");
    if (row.similarity_score !== original.similarity_score) throw new DrawMismatch("filed_score_mismatch");
    if (row.work_part_index !== original.work_part_index) throw new DrawMismatch("filed_shard_mismatch");
    if (sliceKey(row) !== sliceKey(original) || !sameSize(row, original)) throw new DrawMismatch("filed_slice_mismatch");
    if (
      row.decision_stratum !== original.decision_stratum
      || row.stratum_eligible_count !== original.stratum_eligible_count
      || row.stratum_sampled_count !== original.stratum_sampled_count
    ) {
      throw new DrawMismatch("filed_stratum_mismatch");
    }
    yield { row, original };
  }
}

export function fillSamplingChance(rows: readonly SimilarityPairRow[]) {
  const seen = new Map<string, { row: SimilarityPairRow; usable: number }>();
  const byStratum = new Map<string, { eligible: number; sampled: number; completed: number; agreed: number }>();
  for (const row of rows) {
    const key = sliceKey(row);
    const held = seen.get(key) ?? { row, usable: 0 };
    if (!sameSize(held.row, row)) throw new DrawMismatch("returned_slice_count_conflict");
    held.usable += Number(row.readings_agree);
    seen.set(key, held);

    if (row.decision_stratum !== null) {
      const sHeld = byStratum.get(row.decision_stratum) ?? {
        eligible: row.stratum_eligible_count!,
        sampled: row.stratum_sampled_count!,
        completed: 0,
        agreed: 0,
      };
      if (sHeld.eligible !== row.stratum_eligible_count || sHeld.sampled !== row.stratum_sampled_count) {
        throw new DrawMismatch("returned_stratum_count_conflict");
      }
      sHeld.completed++;
      sHeld.agreed += Number(row.readings_agree);
      byStratum.set(row.decision_stratum, sHeld);
    }
  }
  return rows.map(row => {
    const { usable } = seen.get(sliceKey(row))!;
    const stratumCounts = row.decision_stratum === null ? null : byStratum.get(row.decision_stratum)!;
    return SimilarityPairRowSchema.parse({
      ...row,
      slice_pairs_usable: usable,
      sampling_chance: usable / row.slice_pairs_available,
      stratum_completed_count: stratumCounts === null ? null : stratumCounts.completed,
      stratum_agreed_count: stratumCounts === null ? null : stratumCounts.agreed,
    });
  });
}
