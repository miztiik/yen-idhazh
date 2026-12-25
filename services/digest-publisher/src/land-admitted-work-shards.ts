/** How does one add-only batch of admitted Work shards land on main, leaving out any shard main refuses? */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { landCompletedMainBatch } from "@idhazh/data-delivery";
import type { MainDeliveryResult, PushRetry, SafePersistDataCommitter } from "@idhazh/data-delivery";
import type { AdmittedWorkShard } from "./admit-work-receipts";
import { stageOutput } from "./verify-work-receipts";

const DELIVERED = new Set<MainDeliveryResult["status"]>(["landed", "already-on-main", "no-changes"]);

export const isDelivered = (result: MainDeliveryResult | undefined) =>
  result !== undefined && DELIVERED.has(result.status);

export async function landAdmittedWorkShards<Shard extends Pick<AdmittedWorkShard, "files" | "scopes">>(input: {
  repository: string;
  scratchParent: string;
  sourceRevision: string;
  message: string;
  committer: SafePersistDataCommitter;
  retry: PushRetry;
  taskKey: string;
  shards: readonly Shard[];
}): Promise<{ result: MainDeliveryResult | undefined; shards: Shard[]; dropped: Shard[] }> {
  await mkdir(input.scratchParent, { recursive: true });
  const sourceRoot = await mkdtemp(join(input.scratchParent, "work-evidence-"));
  try {
    for (const file of input.shards.flatMap(shard => shard.files)) {
      await stageOutput(sourceRoot, file.path, Buffer.from(file.bytes));
    }
    let shards = [...input.shards];
    const dropped: Shard[] = [];
    let result: MainDeliveryResult | undefined;
    for (let attempt = 0; attempt < 2 && shards.length > 0; attempt++) {
      result = await landCompletedMainBatch({
        authority: {
          write_permissions: [...new Set(shards.flatMap(shard => shard.scopes.flatMap(scope => scope.paths)))],
          delete_permissions: [], committer: input.committer, retry: input.retry, task_key: input.taskKey,
        },
        request: {
          source_tip: input.sourceRevision, message: input.message,
          writes: shards.flatMap(shard => shard.files).map(file => ({
            path: file.path, sha256: file.sha256, immutable: true, baseline: null,
          })),
          deletions: [],
        },
      }, { repository: input.repository, sourceRoot });
      if (result.status !== "integrity-refused" || attempt === 1) break;
      const rejected = new Set(result.refusal_paths);
      const refused = shards.filter(shard => shard.files.some(file => rejected.has(file.path)));
      if (refused.length === 0) break;
      dropped.push(...refused);
      shards = shards.filter(shard => !refused.includes(shard));
    }
    return { result, shards, dropped };
  } finally {
    await rm(sourceRoot, { recursive: true, force: true });
  }
}
