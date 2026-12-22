/** Did a shard's tasks download more than the shard may? */

// The unit `max_downloaded_mb` is written in: megabytes of 1024 * 1024 bytes. A unit, and no knob.
export const BYTES_PER_MEGABYTE = 1024 * 1024;

export type DownloadBudgetReading = Readonly<{
  // What the tasks downloaded to read, or null when nobody measured it.
  downloaded_bytes: number | null;
  over_budget: boolean;
}>;

/**
 * What the shard downloaded, from the bytes each listed folder took, and whether that is more than the budget.
 * Over means strictly more: a shard that downloaded exactly its budget is inside it. A step that chooses its
 * periods by the budget never passes it, so a shard over it means a task downloaded without choosing by it, which
 * is a code defect, and no row can say which task did it. A shard nobody measured is not over.
 */
export function readDownloadBudget(downloaded: ReadonlyMap<string, number> | null, maxDownloadedMb: number): DownloadBudgetReading {
  if (downloaded === null) return { downloaded_bytes: null, over_budget: false };
  let total = 0;
  for (const bytes of downloaded.values()) total += bytes;
  return { downloaded_bytes: total, over_budget: total > maxDownloadedMb * BYTES_PER_MEGABYTE };
}
