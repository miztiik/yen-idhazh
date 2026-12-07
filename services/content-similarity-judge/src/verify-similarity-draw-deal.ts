/** Verify that merge-floor draw rows still belong to their slice-dealt shards. */
import { PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { bisectRight, type DrawSampling } from "./declare-similarity-preparation";
import type { DrawPair } from "./read-prepared-pairs";

const floatCell = (cell: string) => /^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(cell) ? Number(cell) : NaN;
const countCell = (cell: string) => /^[1-9]\d*$/.test(cell) && Number.isSafeInteger(Number(cell)) ? Number(cell) : NaN;

export function verifySimilarityDrawDeal(rows: readonly DrawPair[], sampling: DrawSampling, shards: number): void {
  if (rows.length > sampling.pair_budget) throw new PreparedWorkRefused("Similarity draw exceeds its declared pair budget");
  const edges = sampling.slices.map(one => one.low);
  const groups = sampling.slices.map(() => ({ count: 0, available: 0, judged: 0 }));
  const deal = rows.map(row => {
    const score = floatCell(row.similarity_score);
    const index = bisectRight(edges, score) - 1;
    const slice = sampling.slices[index];
    const judged = countCell(row.slice_pairs_judged), available = countCell(row.slice_pairs_available);
    if (slice === undefined || !Number.isFinite(score) || score > 1
      || slice.bucket !== row.bucket || slice.low !== floatCell(row.slice_low) || slice.high !== floatCell(row.slice_high)
      || !(judged <= available) || sampling.lower_threshold !== floatCell(row.lower_threshold_in_force)
      || sampling.merge_floor !== floatCell(row.upper_threshold_in_force)) {
      throw new PreparedWorkRefused("Similarity row differs from the declared sampling slice");
    }
    const group = groups[index]!;
    if (group.count !== 0 && (group.available !== available || group.judged !== judged)) {
      throw new PreparedWorkRefused("Similarity slice reports conflicting pool or draw counts");
    }
    group.judged = judged;
    group.available = available;
    return { index, rank: group.count++, shard: Number(row.work_part_index) };
  });
  let total = 0;
  const offsets = groups.map(group => {
    if (group.count !== group.judged) throw new PreparedWorkRefused("Similarity slice draw count differs from its rows");
    const offset = total;
    total += group.count;
    return offset;
  });
  if (deal.some(row => (offsets[row.index]! + row.rank) % shards !== row.shard)) {
    throw new PreparedWorkRefused("Prepared similarity pair has an invalid slice-dealt shard assignment");
  }
}
