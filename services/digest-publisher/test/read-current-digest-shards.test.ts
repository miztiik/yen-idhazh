/** Does current intake preserve shard boundaries and reject foreign members? */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { readDigestWorkerItems } from "../../../backend/digest-publication/src/read-digest-worker-items";
import { DATE, selectedArticle, selection, shard, workerPayloads } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { readDigestSelection } from "@idhazh/common-contracts";
import { readCurrentDigestShards } from "../src/read-current-digest-shards";
import { stageCurrentWorkerArchives } from "../src/stage-current-worker-archives";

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

test("a single downloaded ZIP keeps its actual shard and never assigns an unplanned archive", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-worker-archives-"));
  const archiveRoot = join(root, "archives");
  const artifactRoot = join(root, "workers");
  const article = selectedArticle(1, { worker: 1 });
  const selected = readDigestSelection(selection([article]), 3);
  const work = { maxMembers: 30, maxFileBytes: 100_000, maxTotalBytes: 1_000_000 };
  const zip = new ZipFile();
  for (const member of shard(1, workerPayloads(article)).members) {
    zip.addBuffer(Buffer.from(member.bytes), member.name);
  }
  zip.end();
  const chunks: Buffer[] = [];
  for await (const part of zip.outputStream) chunks.push(Buffer.from(part));
  const bytes = Buffer.concat(chunks);
  try {
    await Promise.all([mkdir(archiveRoot), mkdir(artifactRoot)]);
    await writeFile(join(archiveRoot, "items-1.zip"), bytes);
    const input = {
      archiveRoot, artifactRoot, selection: selected, dispatchCount: 3,
      limits: { work, retained: {
        maxArchiveBytes: 100_000, maxExpandedBytes: work.maxTotalBytes, maxFileBytes: work.maxFileBytes,
        maxMembers: work.maxMembers, maxTotalArchiveBytes: 100_000,
        maxResponseBytes: 100_000, maxInventoryEntries: 100,
      } },
      signal: new AbortController().signal,
    };
    await stageCurrentWorkerArchives(input);
    const workers = await readCurrentDigestShards({ ...input, limits: work });
    expect(workers.map(worker => worker.artifact_name)).toEqual(["items-1"]);
    expect(readDigestWorkerItems({
      selection: selected, dispatchCount: 3, accountingDate: DATE, completedShards: workers,
    }).items[0]?.summary?.status).toBe("ok");
    await writeFile(join(archiveRoot, "items-3.zip"), bytes);
    await expect(stageCurrentWorkerArchives(input)).rejects.toThrow("unexpected worker archive");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
