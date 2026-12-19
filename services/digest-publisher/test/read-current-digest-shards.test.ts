/** Does current intake preserve shard boundaries and reject foreign members? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDigestWorkerItems } from "../../../backend/digest-publication/src/read-digest-worker-items";
import { DATE, selectedArticle, selection, shard, workerPayloads } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { readCurrentDigestShards } from "../src/read-current-digest-shards";

test("reads assigned current shards and refuses foreign files and oversized payloads", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-shards-"));
  const first = selectedArticle(1);
  const missing = selectedArticle(2, { worker: 1 });
  const selected = selection([first, missing]);
  const directory = join(root, "items-0");
  const limits = { maxMembers: 30, maxFileBytes: 100_000, maxTotalBytes: 1_000_000 };
  try {
    await mkdir(directory);
    for (const member of shard(0, workerPayloads(first)).members) {
      await writeFile(join(directory, member.name), member.bytes);
    }
    const completed = await readCurrentDigestShards({
      artifactRoot: root, selection: selected, dispatchCount: 2, limits,
    });
    expect(completed.map(shard => shard.artifact_name)).toEqual(["items-0"]);
    const admitted = readDigestWorkerItems({
      selection: selected, dispatchCount: 2, accountingDate: DATE, completedShards: completed,
    });
    expect(admitted.items[0]?.summary?.status).toBe("ok");
    expect(admitted.failedItemIds).toEqual([missing.item_id]);
    await expect(readCurrentDigestShards({
      artifactRoot: root, selection: selected, dispatchCount: 2,
      limits: { ...limits, maxFileBytes: 1 },
    })).rejects.toThrow("byte limit");
    await writeFile(join(directory, `${missing.item_id}.article.json`), "{}");
    await expect(readCurrentDigestShards({
      artifactRoot: root, selection: selected, dispatchCount: 2, limits,
    })).rejects.toThrow("unexpected or nonregular");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
