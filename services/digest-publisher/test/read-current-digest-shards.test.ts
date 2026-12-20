/** Does current intake preserve shard boundaries and reject foreign members? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ZipFile } from "yazl";
import { readDigestWorkerItems } from "../../../backend/digest-publication/src/read-digest-worker-items";
import { DATE, selectedArticle, selection, shard, workerPayloads } from "../../../backend/digest-publication/test/read-worker-fixtures";
import { readDigestSelection } from "@idhazh/common-contracts";
import { selectCurrentWorkerArchives } from "../src/download-current-worker-archives";
import { readCurrentDigestShards } from "../src/read-current-digest-shards";
import { verifyRetainedArchive } from "../src/restore-digest-inputs";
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

test("an authenticated single ZIP keeps its original shard without counting the download files", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-worker-archives-"));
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
    const digest = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    const source = { runId: "17", revision: selected.producer_sha, dispatchCount: 3 };
    const write = { name: "items-1", id: 12, expired: false, digest,
      workflow_run: { id: 17, head_sha: source.revision } };
    const inventory = (...entries: unknown[]) => ({ entries, total_count: entries.length });
    const admitted = selectCurrentWorkerArchives({
      ...source, inventory: inventory(write, { ...write, id: 11, expired: true, digest: null }),
    });
    expect([...admitted]).toEqual([[1, { id: 12, digest }]]);
    const archives = [...admitted].map(([shard, declaration]) => {
      verifyRetainedArchive(declaration, bytes);
      return { shard, bytes };
    });
    const input = {
      archives, artifactRoot: root, selection: selected, dispatchCount: source.dispatchCount, limits: work,
      signal: new AbortController().signal,
    };
    await stageCurrentWorkerArchives(input);
    const workers = await readCurrentDigestShards({ ...input, limits: work });
    expect(workers.map(worker => worker.artifact_name)).toEqual(["items-1"]);
    expect(readDigestWorkerItems({
      selection: selected, dispatchCount: 3, accountingDate: DATE, completedShards: workers,
    }).items[0]?.summary?.status).toBe("ok");
    expect(() => selectCurrentWorkerArchives({ ...source, inventory: inventory({ ...write, name: "items-3" }) }))
      .toThrow("unexpected worker archive");
    expect(() => selectCurrentWorkerArchives({
      ...source, inventory: inventory({ ...write, workflow_run: { ...write.workflow_run, id: 18 } }),
    })).toThrow("another source");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30_000);
