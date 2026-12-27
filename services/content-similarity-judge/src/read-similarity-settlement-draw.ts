/** Reopen only the admitted receipt and its exact prepared draw bytes for settlement. */
import { CouncilReadyReceiptSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { COUNCIL_DIRECTORY, measureBytes, PreparedWorkRefused, readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { typedPairRow } from "./declare-similarity-pair-row";
import { DrawSamplingSchema, ScorePoolSchema, sameAttempt } from "./declare-similarity-preparation";
import type { SimilaritySettlementInput } from "./declare-similarity-settlement";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import { readPairCsv, readPreparedTreeCases, similaritySlots, verifyPreparedPairProvenance } from "./read-prepared-pairs";
import { decodeUtf8 } from "./read-similarity-config";
import { verifySimilarityDrawDeal } from "./verify-similarity-draw-deal";

const json = (bytes: Buffer): unknown => JSON.parse(decodeUtf8(bytes));

export async function readSimilaritySettlementDraw(root: string, input: SimilaritySettlementInput) {
  try { return await readAdmittedDraw(root, input); }
  catch (cause) {
    if (cause instanceof PreparedWorkRefused) throw cause;
    throw new PreparedWorkRefused("Similarity prepared draw does not match its admitted receipt", { cause });
  }
}

async function readAdmittedDraw(root: string, input: SimilaritySettlementInput) {
  const { cell, trial, preparedFiles } = input;
  const slots = similaritySlots(cell, trial);
  const receiptBytes = input.preparationReceiptBytes
    ?? await readCouncilFile(root, `${COUNCIL_DIRECTORY}/${slots.invocation}/${slots.receipt}`);
  if (measureBytes(receiptBytes).sha256 !== input.preparationHash) throw new Error("Similarity receipt differs from the admitted receipt");
  const receipt = CouncilReadyReceiptSchema.parse(json(receiptBytes));
  if (cell.judge_id !== SIMILARITY_JUDGE_ID || receipt.judge_id !== cell.judge_id || receipt.git_sha !== cell.git_sha
    || !sameAttempt(receipt, cell) || receipt.shards !== cell.shards) throw new Error("Similarity draw belongs to another invocation");
  const declared = new Set(receipt.files.map(file => file.path)), modern = declared.has(slots.draw);
  if (declared.size !== receipt.files.length || preparedFiles.size !== declared.size
    || modern === declared.has(slots.legacy) || modern !== declared.has(slots.sampling)
    || receipt.files.some(file => ![slots.draw, slots.legacy, slots.sampling, slots.pool, slots.tree_cases].includes(file.path))) {
    throw new Error("Similarity ready receipt does not declare exactly its draw files");
  }
  for (const proof of receipt.files) {
    const bytes = preparedFiles.get(proof.path);
    if (bytes === undefined || bytes.byteLength !== proof.size_bytes || measureBytes(bytes).sha256 !== proof.sha256) {
      throw new Error("Similarity prepared bytes differ from their receipt");
    }
  }
  const drawBytes = preparedFiles.get(modern ? slots.draw : slots.legacy)!;
  const sampling = modern ? DrawSamplingSchema.parse(json(preparedFiles.get(slots.sampling)!)) : undefined;
  if (sampling !== undefined && !sameAttempt(sampling, cell)) throw new Error("Similarity sampling names another invocation");
  const rows = readPairCsv(drawBytes, !modern);
  verifyPreparedPairProvenance(rows, cell);
  if (sampling !== undefined) {
    if (!rows.length) throw new Error("A ready merge-floor draw cannot be empty");
    if (rows.some(row => row.scorer_model !== rows[0]!.scorer_model || row.cosine_weight !== rows[0]!.cosine_weight)) {
      throw new Error("A merge-floor draw must carry one scoring recipe");
    }
    verifySimilarityDrawDeal(rows, sampling, cell.shards);
  }
  const readPoolPayload = () => {
    const bytes = preparedFiles.get(slots.pool);
    if (bytes === undefined) return null;
    try {
      const pool = ScorePoolSchema.parse(json(bytes));
      if (sameAttempt(pool, cell)) return pool;
    } catch { /* A declared but unreadable histogram does not erase the review. */ }
    return null;
  };
  return {
    sampling,
    draw: rows.map(typedPairRow),
    treeCases: preparedFiles.has(slots.tree_cases) ? readPreparedTreeCases(preparedFiles.get(slots.tree_cases)!, cell) : undefined,
    readHistogram() {
      const pool = readPoolPayload();
      if (pool !== null) return pool.histogram;
      if (preparedFiles.has(slots.pool)) {
        writeEventLine({ stage: "review-thresholds", date: cell.date, run_id: cell.run_id,
          attempt: cell.attempt, reason: "no_usable_score_pool" });
      }
      return null;
    },
    readStrata() {
      const pool = readPoolPayload();
      if (pool === null || pool.decision_strata === null) return undefined;
      return {
        decision_strata: pool.decision_strata,
        slice_strata: pool.slice_strata,
      };
    },
  };
}
