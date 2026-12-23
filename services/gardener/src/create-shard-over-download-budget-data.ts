/** What does the event say when a shard is over its download budget, and which folders took the most? */
import { MAX_HEAVIEST_FOLDERS_NAMED } from "@idhazh/common-contracts";
import type { GardenerEventData } from "@idhazh/common-contracts";

type Over = Readonly<{ shard: number; downloadedBytes: number; maxDownloadedMb: number }>;

export function createShardOverDownloadBudgetData(
  over: Over, downloaded: ReadonlyMap<string, number>,
): GardenerEventData<"ShardOverDownloadBudget"> {
  const heaviest = [...downloaded].sort(([left, mine], [right, theirs]) => theirs - mine || (left < right ? -1 : left > right ? 1 : 0));
  return {
    severity: "error",
    shard: over.shard,
    downloaded_bytes: over.downloadedBytes,
    max_downloaded_mb: over.maxDownloadedMb,
    heaviest_folders: heaviest.slice(0, MAX_HEAVIEST_FOLDERS_NAMED).map(([folder, bytes]) => ({ folder, bytes })),
  };
}
