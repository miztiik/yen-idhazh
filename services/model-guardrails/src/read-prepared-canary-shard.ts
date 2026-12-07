/** How do the prepared worker and caller identify the exact bytes and slots admitted by Council? */
import { CanaryRunRowSchema } from "@idhazh/common-contracts";
import type { CanaryRunRow, CouncilCell } from "@idhazh/common-contracts";
import {
  COUNCIL_DIRECTORY, councilShardSlots as sharedSlots, measureBytes, PreparedWorkRefused,
  readCouncilFile, readDeclaredCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";
import { ReadyReceiptSchema } from "./declare-prepared-judge-contracts";

export {
  councilDestination, ensureCouncilDirectory, measureBytes, PreparedWorkRefused, readCouncilFile,
} from "@idhazh/serve-pipeline-apis/council-files";

export function councilShardSlots(cell: CouncilCell, trial: boolean) {
  const { date, judge_id: judge, shard } = cell;
  const { scratch, ...slots } = sharedSlots(cell, trial);
  return {
    ...slots,
    selection: `${scratch}/selection/${judge}/${date}-${judge}.jsonl`,
    verdict: `${scratch}/verdicts/${judge}/${date}-${judge}-${String(shard).padStart(2, "0")}.jsonl`,
  };
}

function decode(bytes: Buffer): string {
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
}

export async function readPreparedCanaryShard(
  root: string, cell: CouncilCell, trial: boolean, expectedReceiptSha256?: string,
) {
  try {
    const slots = councilShardSlots(cell, trial);
    const invocation = `${COUNCIL_DIRECTORY}/${slots.invocation}`;
    const receiptBytes = await readCouncilFile(root, `${invocation}/${slots.receipt}`);
    const receiptSha256 = measureBytes(receiptBytes).sha256;
    if (expectedReceiptSha256 !== undefined && expectedReceiptSha256 !== receiptSha256) {
      throw new PreparedWorkRefused("Ready receipt differs from the admitted receipt");
    }
    const receipt = ReadyReceiptSchema.parse(JSON.parse(decode(receiptBytes)));
    const file = receipt.files[0];
    if (receipt.run_id !== cell.run_id || receipt.attempt !== cell.attempt || receipt.git_sha !== cell.git_sha
      || receipt.judge_id !== cell.judge_id || receipt.date !== cell.date || receipt.shards !== cell.shards
      || file.path !== slots.selection || file.size_bytes === 0) {
      throw new PreparedWorkRefused("Ready preparation does not belong to this cell");
    }
    const bytes = await readDeclaredCouncilFile(root, invocation, file);
    // The current producer separates complete, pretty-printed objects with a blank line.
    const text = decode(bytes).trim();
    if (text === "") throw new PreparedWorkRefused("Ready preparation contains no records");
    const rows: CanaryRunRow[] = [];
    for (const [index, block] of text.split(/\r?\n[ \t]*\r?\n/).entries()) {
      const row = CanaryRunRowSchema.parse(JSON.parse(block));
      if (row.date !== cell.date) throw new PreparedWorkRefused("Foreign UTC day in ready preparation");
      if (index % cell.shards === cell.shard) rows.push(row);
    }
    return { slots, invocation, rows, receiptSha256 };
  } catch (error) {
    if (error instanceof PreparedWorkRefused) throw error;
    throw new PreparedWorkRefused("Ready preparation is missing or invalid", { cause: error });
  }
}
