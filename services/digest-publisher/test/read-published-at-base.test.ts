/** Does publication history come from the fetched base, not the live checkout? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  COMPACT_INDEX_VERSION, deriveDigestItemId, deriveUrlKey, PUBLISHED_ROW_SCHEMA_VERSION, PublishedRowSchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { createFileId, createUnitId, persistLedger } from "@idhazh/ledger-file-writer";
import { buildEnvelopeMetadata } from "../../../packages/ledger-file-writer/src/parquet/envelope-footer";
import { buildIdentityCells } from "../../../packages/ledger-file-writer/src/row-identity";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";
import { readPublishedAtBase } from "../src/read-published-at-base";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("reads only the published rows visible at each fetched base", async () => {
  const root = await mkdtemp(join(process.cwd(), "published-base-test-"));
  const snapshots: PublisherBaseSnapshot[] = [];
  const day = "2026-12-18";
  const registration = {
    name: "published", family: "published", grain: "raw-and-compact" as const,
    lifecycle_status: "active" as const, prefix: ["published"],
  };
  try {
    const remote = join(root, "origin.git");
    const repo = join(root, "repo");
    git(root, "init", "--bare", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", remote);
    const write = async (url: string, run: number) => {
      const urlKey = deriveUrlKey(url);
      const result = await persistLedger({
        ledger: "published", registryEntry: registration,
        rowContract: { schema: PublishedRowSchema, schemaVersion: PUBLISHED_ROW_SCHEMA_VERSION },
        outputRoot: join(repo, "state"),
        writerContext: WriterIdentitySchema.parse({
          run_id: `${day}-${run}`, attempt: 1, job: "assemble", shard: 0,
          producer: "test.publisher", git_sha: "a".repeat(40),
        }),
        ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "zstd" },
        period: { tier: "raw", covers: day },
        rows: [{ version: PUBLISHED_ROW_SCHEMA_VERSION, url_key: urlKey,
          published_on: day, item_id: deriveDigestItemId(urlKey) }],
      });
      expect(result.status).toBe("written");
      return urlKey;
    };
    const oldKey = await write("https://example.test/old", 1);
    git(repo, "add", "state");
    git(repo, "commit", "-m", "first publication");
    git(repo, "push", "origin", "main");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: root, control: { deadline: performance.now() + 180_000 },
        limits: { maxFiles: 50, maxFileBytes: 2_000_000, maxTotalBytes: 8_000_000 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const first = await create();
    const newKey = deriveUrlKey("https://example.test/new");
    const writer = WriterIdentitySchema.parse({
      run_id: `${day}-2`, attempt: 1, job: "assemble", shard: 0,
      producer: "test.publisher", git_sha: "a".repeat(40),
    });
    const unit = createUnitId({
      ledger: "published", covers: day, runId: writer.run_id, job: writer.job,
      pipelineName: writer.pipeline_name, taskName: writer.task_name,
      shard: writer.shard, producer: writer.producer,
    });
    const clock = 123456789;
    const file = createFileId({ unit, attempt: writer.attempt, writtenAtMs: clock });
    const rows = Buffer.from(`${JSON.stringify({
      ...buildIdentityCells("published", day, writer, unit),
      version: PUBLISHED_ROW_SCHEMA_VERSION, url_key: newKey,
      published_on: day, item_id: deriveDigestItemId(newKey),
    })}\n`);
    const metadata = buildEnvelopeMetadata({
      rowSchemaVersion: PUBLISHED_ROW_SCHEMA_VERSION, tier: "raw", ledger: "published",
      covers: day, period: null, writtenAtMs: clock, identity: writer, unitId: unit, fileId: file,
      contentSha256: createHash("sha256").update(rows).digest("hex"),
      writerVersion: "test", compression: "none", builtFrom: null,
    });
    metadata.set("writer", "idhazh.ledger.json_lines");
    const raw = join(repo, "state", "raw", "published", "2026", "12", "18");
    await mkdir(raw, { recursive: true });
    await writeFile(join(raw, `${file}.json`), Buffer.concat([
      Buffer.from(`${JSON.stringify(Object.fromEntries(metadata))}\n`), rows,
    ]));
    await writeFile(join(raw, "broken.parquet"), "not a ledger container");
    git(repo, "add", "state");
    git(repo, "commit", "-m", "second publication");
    git(repo, "push", "origin", "main");
    const second = await create();
    const firstHistory = await readPublishedAtBase({ base: first, days: [day, "2026-12-17"], registration });
    const secondHistory = await readPublishedAtBase({ base: second, days: [day], registration });
    expect(firstHistory.urlKeys).toEqual(new Set([oldKey]));
    expect(secondHistory.urlKeys).toEqual(new Set([oldKey, newKey]));
    expect(firstHistory.coverage.map(result => result.status)).toEqual(["rows", "missing"]);
    expect(secondHistory.coverage[0]?.status).toBe("partial");
    expect(secondHistory.warnings).toEqual([{
      day, path: "state/raw/published/2026/12/18/broken.parquet", reason: "unreadable-ledger-file",
    }]);

    const compactMetadata = buildEnvelopeMetadata({
      rowSchemaVersion: PUBLISHED_ROW_SCHEMA_VERSION, tier: "compact", ledger: "published",
      covers: day, period: "daily", writtenAtMs: clock, identity: writer, unitId: unit, fileId: file,
      contentSha256: createHash("sha256").update(rows).digest("hex"),
      writerVersion: "test", compression: "none", builtFrom: 1,
    });
    compactMetadata.set("writer", "idhazh.ledger.json_lines");
    const compactBytes = Buffer.concat([
      Buffer.from(`${JSON.stringify(Object.fromEntries(compactMetadata))}\n`), rows,
    ]);
    const compact = join(repo, "state", "compact", "published");
    await mkdir(join(compact, "daily", "2026", "12"), { recursive: true });
    await mkdir(join(compact, "index"), { recursive: true });
    await writeFile(join(compact, "daily", "2026", "12", "18.json"), compactBytes);
    const indexPath = join(compact, "index", "daily.json");
    await writeFile(indexPath, JSON.stringify({
      version: COMPACT_INDEX_VERSION, ledger: "published", period: "daily",
      entries: [{ covers: day, rows: 1, bytes: compactBytes.length }], coverage: [],
    }));
    git(repo, "add", "state");
    git(repo, "commit", "-m", "compact publication");
    git(repo, "push", "origin", "main");
    const compactBase = await create();
    const compactHistory = await readPublishedAtBase({ base: compactBase, days: [day], registration });
    expect(compactHistory.urlKeys).toEqual(new Set([newKey]));
    expect(compactHistory.coverage[0]?.status).toBe("rows");

    await writeFile(indexPath, "{not a valid index");
    git(repo, "add", "state");
    git(repo, "commit", "-m", "corrupt index");
    git(repo, "push", "origin", "main");
    const corruptBase = await create();
    await expect(readPublishedAtBase({ base: corruptBase, days: [day], registration })).rejects.toThrow();
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
