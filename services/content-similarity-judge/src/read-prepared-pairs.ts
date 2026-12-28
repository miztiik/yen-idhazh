/** Read the exact prepared similarity draw for this part, without rescoring or changing allocation. */
import { parse } from "csv-parse/sync";
import { z } from "zod";
import { CouncilReadyReceiptSchema, Sha256Schema } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import {
  COUNCIL_DIRECTORY, councilShardSlots, measureBytes, PreparedWorkRefused, readCouncilFile, readDeclaredCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";
import { SIMILARITY_JUDGE_ID } from "./declare-similarity-shard";
import { DrawSamplingSchema, sameAttempt } from "./declare-similarity-preparation";
import { PreparedTreeCasesSchema } from "./declare-tree-judge-files";
import { decodeUtf8 } from "./read-similarity-config";
import { verifySimilarityDrawDeal } from "./verify-similarity-draw-deal";

export const STRATUM_DRAW_COLUMNS = [
  "decision_stratum",
  "stratum_eligible_count",
  "stratum_sampled_count",
  "stratum_sampling_probability",
  "stratum_completed_count",
  "stratum_agreed_count",
] as const;

export const DRAW_COLUMNS = [
  "version", "date", "run_id", "work_part_index", "pair_key", "left_url_key", "right_url_key",
  "similarity_score", "cosine", "headline", "scorer_model", "cosine_weight", "bucket", "slice_low", "slice_high",
  "slice_pairs_available", "slice_pairs_judged", "slice_pairs_usable", "sampling_chance",
  "lower_threshold_in_force", "upper_threshold_in_force",
  ...STRATUM_DRAW_COLUMNS,
  "rescaled_score", "verdict", "verdict_swapped", "readings_agree", "verdict_reason", "verdict_swapped_reason",
  "first_token_margin", "judge_model", "prompt_digest", "grammar_digest", "decode_seconds", "tokens_in",
  "tokens_out", "judge_temperature", "grammar_applied", "first_token_probabilities", "thinking_spans",
  "judge_policy_version", "config_versions",
] as const;
export const VERDICT_COLUMNS = DRAW_COLUMNS.slice(DRAW_COLUMNS.indexOf("verdict"), -1);
const TextCells = z.record(z.enum(DRAW_COLUMNS), z.string());
export type DrawPair = z.infer<typeof TextCells>;

export function similaritySlots(cell: CouncilCell, trial: boolean) {
  const slots = councilShardSlots(cell, trial);
  const stem = `${cell.date}-${SIMILARITY_JUDGE_ID}`;
  const selection = `${slots.scratch}/selection/${SIMILARITY_JUDGE_ID}/${stem}`;
  return {
    ...slots,
    draw: `${selection}.merge-floor.csv`,
    legacy: `${selection}.csv`,
    sampling: `${selection}.draw-sampling.json`,
    pool: `${selection}.score-pool.json`,
    tree_cases: `${selection}.tree-cases.json`,
    verdict: `${slots.scratch}/verdicts/${SIMILARITY_JUDGE_ID}/${stem}-${String(cell.shard).padStart(2, "0")}.csv`,
    tree_verdict: `${slots.scratch}/verdicts/${SIMILARITY_JUDGE_ID}/${stem}-tree-${String(cell.shard).padStart(2, "0")}.json`,
    runner: `${slots.scratch}/metrics/${SIMILARITY_JUDGE_ID}/${cell.shard}.csv`,
  };
}

const STRATUM_COLUMN_SET: ReadonlySet<string> = new Set(STRATUM_DRAW_COLUMNS);
const REASON_COLUMNS: ReadonlySet<string> = new Set(["verdict_reason", "verdict_swapped_reason"]);
// Headers written before a column existed. Intake reads each absent cell as empty.
const PRE_SCORE_COLUMNS = DRAW_COLUMNS.filter(name => name !== "rescaled_score");
const PRE_REASON_COLUMNS = PRE_SCORE_COLUMNS.filter(name => !REASON_COLUMNS.has(name));
const LEGACY_37_COLUMNS = PRE_REASON_COLUMNS.filter(name => !STRATUM_COLUMN_SET.has(name));
const LEGACY_35_COLUMNS = LEGACY_37_COLUMNS.filter(name => name !== "tokens_in" && name !== "tokens_out");

export function readPairCsv(bytes: Buffer, allowLegacy = false): DrawPair[] {
  const headers: readonly (readonly string[])[] = [DRAW_COLUMNS, PRE_SCORE_COLUMNS, PRE_REASON_COLUMNS,
    ...(allowLegacy ? [LEGACY_37_COLUMNS, LEGACY_35_COLUMNS] : [])];
  let absent: readonly string[] | undefined;
  const raw: unknown = parse(decodeUtf8(bytes), { columns(names: string[]) {
    if (!headers.some(expected =>
      names.length === expected.length && names.every((name, index) => name === expected[index]))) {
      throw new PreparedWorkRefused("Similarity CSV has an unexpected field set");
    }
    absent = DRAW_COLUMNS.filter(name => !names.includes(name));
    return names;
  } });
  if (absent === undefined) throw new PreparedWorkRefused("Similarity CSV has no header");
  const blanks = Object.fromEntries(absent.map(name => [name, ""]));
  return z.array(TextCells).parse(Array.isArray(raw) ? raw.map(row => ({ ...row, ...blanks })) : raw);
}

export function verifyPreparedPairProvenance(rows: readonly DrawPair[], cell: CouncilCell) {
  const seen = new Set<string>();
  for (const row of rows) {
    const shard = Number(row.work_part_index);
    if (row.date !== cell.date || row.run_id !== cell.run_id || !/^(0|[1-9]\d*)$/.test(row.work_part_index)
      || shard >= cell.shards
      || row.left_url_key >= row.right_url_key || seen.has(row.pair_key)
      || !Sha256Schema.safeParse(row.left_url_key).success || !Sha256Schema.safeParse(row.right_url_key).success
      || row.pair_key !== measureBytes(Buffer.from(row.left_url_key + row.right_url_key)).sha256
      || row.sampling_chance !== "" || row.slice_pairs_usable !== ""
      || row.stratum_completed_count !== "" || row.stratum_agreed_count !== ""
      || VERDICT_COLUMNS.some(column => row[column] !== (column === "readings_agree" ? "False" : ""))) {
      throw new PreparedWorkRefused("Prepared similarity pair has invalid provenance or already carries a grade");
    }
    seen.add(row.pair_key);
  }
}

export async function readPreparedPairs(root: string, cell: CouncilCell, trial: boolean, expectedSha?: string) {
  const slots = similaritySlots(cell, trial);
  const invocation = `${COUNCIL_DIRECTORY}/${slots.invocation}`;
  const bytes = await readCouncilFile(root, `${invocation}/${slots.receipt}`);
  const receiptSha256 = measureBytes(bytes).sha256;
  if (expectedSha !== undefined && receiptSha256 !== expectedSha) {
    throw new PreparedWorkRefused("Similarity receipt differs from the admitted receipt");
  }
  const receipt = CouncilReadyReceiptSchema.extend({
    files: CouncilReadyReceiptSchema.shape.files.max(4),
  }).parse(JSON.parse(decodeUtf8(bytes)));
  if (receipt.run_id !== cell.run_id || receipt.attempt !== cell.attempt || receipt.git_sha !== cell.git_sha
    || receipt.judge_id !== SIMILARITY_JUDGE_ID || cell.judge_id !== SIMILARITY_JUDGE_ID
    || receipt.date !== cell.date || receipt.shards !== cell.shards || cell.shard >= cell.shards) {
    throw new PreparedWorkRefused("Similarity preparation does not belong to this cell");
  }
  const files = new Map(receipt.files.map(file => [file.path, file]));
  const draw = files.get(slots.draw);
  const legacy = files.get(slots.legacy);
  if (files.size !== receipt.files.length || (draw === undefined) === (legacy === undefined)
    || files.has(slots.sampling) !== (draw !== undefined)
    || receipt.files.some(file => ![slots.draw, slots.legacy, slots.sampling, slots.pool, slots.tree_cases].includes(file.path))) {
    throw new PreparedWorkRefused("Similarity ready receipt does not declare its exact draw files");
  }
  const found = new Map(await Promise.all(receipt.files.map(async file =>
    [file.path, await readDeclaredCouncilFile(root, invocation, file)] as const)));
  const rows = readPairCsv(found.get((draw ?? legacy)!.path)!);
  verifyPreparedPairProvenance(rows, cell);
  if (rows.length === 0) throw new PreparedWorkRefused("A ready similarity draw cannot be empty");
  if (draw !== undefined) {
    let sampling;
    try { sampling = DrawSamplingSchema.parse(JSON.parse(decodeUtf8(found.get(slots.sampling)!))); }
    catch (cause) { throw new PreparedWorkRefused("Similarity sampling declaration is invalid", { cause }); }
    if (!sameAttempt(sampling, cell)) throw new PreparedWorkRefused("Similarity sampling declaration belongs to a different attempt");
    verifySimilarityDrawDeal(rows, sampling, cell.shards);
  }
  const tree = found.has(slots.tree_cases) ? readPreparedTreeCases(found.get(slots.tree_cases)!, cell) : undefined;
  return {
    slots, invocation, receiptSha256, total: rows.length, rows: rows.filter(row => Number(row.work_part_index) === cell.shard),
    treeCases: tree?.cases.filter(held => held.shard === cell.shard) ?? [],
  };
}

export function readPreparedTreeCases(bytes: Buffer, cell: CouncilCell) {
  let tree;
  try { tree = PreparedTreeCasesSchema.parse(JSON.parse(decodeUtf8(bytes))); }
  catch (cause) { throw new PreparedWorkRefused("Similarity tree cases are invalid", { cause }); }
  if (!sameAttempt(tree, cell) || tree.shards !== cell.shards) {
    throw new PreparedWorkRefused("Similarity tree cases belong to a different attempt");
  }
  return tree;
}
