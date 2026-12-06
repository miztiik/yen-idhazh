/** How do the prepared worker and caller identify the exact bytes and slots admitted by Council? */
import { createHash } from "node:crypto";
import { lstat, mkdir, open } from "node:fs/promises";
import { join } from "node:path";
import { CanaryRunRowSchema } from "@idhazh/common-contracts";
import type { CanaryRunRow } from "@idhazh/common-contracts";
import { COUNCIL_DIRECTORY, ReadyReceiptSchema } from "./declare-prepared-judge-contracts";
import type { CouncilCell } from "./declare-prepared-judge-contracts";

export class PreparedWorkRefused extends Error {}

export function measureBytes(bytes: Uint8Array) {
  return { size_bytes: bytes.byteLength, sha256: createHash("sha256").update(bytes).digest("hex") };
}

export function councilShardSlots(cell: CouncilCell, trial: boolean) {
  const { run_id: run, attempt, date, judge_id: judge, shard } = cell;
  const invocation = trial ? `trials/${run}/${attempt}/${judge}` : `runs/${run}/${attempt}`;
  const scratch = trial ? "scratch/" : "";
  return {
    invocation,
    bundle: `${COUNCIL_DIRECTORY}/outgoing/shard-${judge}-${date}-${shard}`,
    event: `events/${judge}/${date}/${shard}.jsonl`,
    receipt: `${date}/preparation/${judge}/receipt.json`,
    selection: `${scratch}${date}/selection/${judge}/${date}-${judge}.jsonl`,
    verdict: `${scratch}${date}/verdicts/${judge}/${date}-${judge}-${String(shard).padStart(2, "0")}.jsonl`,
    manifest: `${date}/reports/${judge}/${shard}.json`,
    outcome: `${scratch}${date}/outcomes/${judge}/${shard}.csv`,
  };
}

function pathParts(relative: string): string[] {
  const parts = relative.split("/");
  if (parts.some(part => !part || part === "." || part === ".." || /[\\:\x00-\x1f]/.test(part))) {
    throw new PreparedWorkRefused("Unsafe Council slot");
  }
  return parts;
}

async function checkParents(root: string, parts: readonly string[], create: boolean): Promise<string> {
  let parent = root;
  for (const part of parts) {
    parent = join(parent, part);
    const existing = await lstat(parent, { throwIfNoEntry: false });
    if (existing === undefined && create) {
      await mkdir(parent, { recursive: true });
    }
    if (!(await lstat(parent)).isDirectory()) {
      throw new PreparedWorkRefused("Council slot is not under regular directories");
    }
  }
  return parent;
}

export const ensureCouncilDirectory = (root: string, relative: string) =>
  checkParents(root, pathParts(relative), true);

export async function readCouncilFile(root: string, relative: string, size?: number): Promise<Buffer> {
  const parts = pathParts(relative);
  const parent = await checkParents(root, parts.slice(0, -1), false);
  const target = join(parent, parts.at(-1)!);
  const before = await lstat(target);
  if (!before.isFile() || (size !== undefined && before.size !== size)) {
    throw new PreparedWorkRefused("Council file type or length differs from its declaration");
  }
  const handle = await open(target, "r");
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino
      || opened.size !== before.size) {
      throw new PreparedWorkRefused("Council file changed while opening it");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function councilDestination(root: string, relative: string, exists = false): Promise<string> {
  const parts = pathParts(relative);
  const parent = await checkParents(root, parts.slice(0, -1), true);
  const target = join(parent, parts.at(-1)!);
  const info = await lstat(target, { throwIfNoEntry: false });
  if (info !== undefined && (!exists || !info.isFile())) {
    throw new PreparedWorkRefused("Council destination already exists or is not regular");
  }
  return target;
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
    const bytes = await readCouncilFile(root, `${invocation}/${slots.selection}`, file.size_bytes);
    const evidence = measureBytes(bytes);
    if (evidence.sha256 !== file.sha256 || evidence.size_bytes !== file.size_bytes) {
      throw new PreparedWorkRefused("Ready bytes differ from their receipt");
    }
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
