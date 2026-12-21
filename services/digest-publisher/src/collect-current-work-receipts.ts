/** Which sealed Work receipts did the current run upload, and could every one be fetched? */
import type { WorkReceiptArchives } from "./admit-work-receipts";

/** Receipts are evidence, not input: a failed fetch marks them unavailable and never stops publication. */
export async function collectCurrentWorkReceipts(
  receipts: AsyncIterable<{ shard: number; bytes: Uint8Array }>, signal: AbortSignal,
): Promise<WorkReceiptArchives> {
  const archives = new Map<number, Uint8Array>();
  try {
    for await (const { shard, bytes } of receipts) archives.set(shard, bytes);
    return { archives, unavailable: false };
  } catch {
    signal.throwIfAborted();
    return { archives, unavailable: true };
  }
}
