/** File the admitted shards' exact pair batch and count runner reports before reviewing history. */
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { PreparedWorkRefused } from "@idhazh/serve-pipeline-apis/council-files";
import { PAIR_LEDGER } from "./declare-similarity-history";
import { readSimilarityPairRows, SimilarityPairRowContract, type SimilarityPairRow } from "./declare-similarity-pair-row";
import { compareText, type DrawSampling } from "./declare-similarity-preparation";
import { readSimilarityRunner, type SimilarityRunnerRow } from "./declare-similarity-runner-row";
import type { SimilaritySettlementInput } from "./declare-similarity-settlement";
import { DrawMismatch, fillSamplingChance, indexPairs, matchedReturns } from "./match-similarity-returns";
import { similaritySlots } from "./read-prepared-pairs";

const PRODUCER = "stages.file_pair_verdicts";

function admittedPairs(input: SimilaritySettlementInput, draw: readonly SimilarityPairRow[], sampling?: DrawSampling) {
  const { cell, trial } = input, rows: SimilarityPairRow[] = [], readings: SimilarityRunnerRow[] = [];
  const seen = new Set<number>();
  let verdictFiles = 0;
  const shards = [...input.shards].sort((a, b) => compareText(similaritySlots(a.cell, trial).verdict, similaritySlots(b.cell, trial).verdict));
  for (const { cell: owner, files } of shards) {
    if (owner.date !== cell.date || owner.run_id !== cell.run_id || owner.attempt !== cell.attempt || owner.git_sha !== cell.git_sha
      || owner.judge_id !== cell.judge_id || owner.shards !== cell.shards || !Number.isSafeInteger(owner.shard) || owner.shard < 0
      || owner.shard >= cell.shards || seen.has(owner.shard)) throw new Error("Similarity returns do not name a distinct selected shard");
    seen.add(owner.shard);
    const slots = similaritySlots(owner, trial);
    const verdict = files.get(slots.verdict), runner = files.get(slots.runner);
    const owned = [verdict, runner, files.get(slots.tree_verdict)].filter(bytes => bytes !== undefined).length;
    if (files.size !== owned) throw new Error("Similarity shard contains an unowned return");
    if (verdict !== undefined) {
      const returned = readSimilarityPairRows(verdict);
      if (returned.some(row => row.work_part_index !== owner.shard)) throw new Error("Similarity grade belongs to another shard");
      rows.push(...returned);
      verdictFiles++;
    }
    if (runner !== undefined) {
      const reading = readSimilarityRunner(runner);
      if (reading.work_part_index !== owner.shard || reading.date !== cell.date || reading.run_id !== cell.run_id) {
        throw new Error("Similarity runner belongs to another shard or digest");
      }
      readings.push(reading);
    }
  }
  const drawn = indexPairs(draw, cell.date, cell.run_id, "draw");
  for (const { row, original } of matchedReturns(drawn, rows, cell.date, cell.run_id)) {
    if (sampling === undefined) continue;
    if (row.lower_threshold_in_force !== original.lower_threshold_in_force || row.upper_threshold_in_force !== original.upper_threshold_in_force) {
      throw new DrawMismatch("filed_sampling_reference_mismatch");
    }
    if (row.cosine !== original.cosine || row.rescaled_score !== original.rescaled_score
      || row.headline !== original.headline || row.scorer_model !== original.scorer_model
      || row.cosine_weight !== original.cosine_weight) {
      throw new DrawMismatch("filed_scoring_terms_mismatch");
    }
  }
  const batch = fillSamplingChance(rows).map(row => ({ ...row, version: SimilarityPairRowContract.schemaVersion }));
  return { batch, readings, verdictFiles };
}

export async function fileSimilarityPairs(input: SimilaritySettlementInput, draw: readonly SimilarityPairRow[], sampling?: DrawSampling) {
  const { cell } = input;
  let admitted;
  try { admitted = admittedPairs(input, draw, sampling); }
  catch (cause) {
    throw new PreparedWorkRefused("Similarity returns do not match their admitted shard and draw", { cause });
  }
  const { batch, readings, verdictFiles } = admitted;
  const persisted = await input.save(PAIR_LEDGER, SimilarityPairRowContract, batch, PRODUCER);
  const filed = persisted || batch.length === 0 ? batch : null;
  process.stdout.write(`${recordEventLine({ stage: "file-pair-verdicts", date: cell.date, run_id: cell.run_id,
    shards_expected: cell.shards, shards_present: verdictFiles, rows_filed: persisted ? batch.length : 0, runners_reported: readings.length })}\n`);
  return { filed, persisted: persisted && batch.length > 0, readings };
}
