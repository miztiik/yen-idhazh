/** Does publication history come from the fetched base, not the live checkout? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import {
  deriveDigestItemId, deriveUrlKey, PUBLISHED_ROW_SCHEMA_VERSION, PublishedRowSchema, WriterIdentitySchema,
} from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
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
    const newKey = await write("https://example.test/new", 2);
    git(repo, "add", "state");
    git(repo, "commit", "-m", "second publication");
    git(repo, "push", "origin", "main");
    const second = await create();
    const firstHistory = await readPublishedAtBase({ base: first, days: [day, "2026-12-17"], registration });
    const secondHistory = await readPublishedAtBase({ base: second, days: [day], registration });
    expect(firstHistory.urlKeys).toEqual(new Set([oldKey]));
    expect(secondHistory.urlKeys).toEqual(new Set([oldKey, newKey]));
    expect(firstHistory.coverage.map(result => result.status)).toEqual(["rows", "missing"]);
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 180_000);
