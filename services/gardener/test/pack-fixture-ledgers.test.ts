/** Does a pack of a test site's tree fail when the compaction sets one of the tree's files aside? */
import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FeedHealthRowContract } from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { packFixtureLedgers } from "../src/pack-fixture-ledgers";
import { makeFolder, removeCheckouts } from "./make-checkout";

const GIT_SHA = "0".repeat(40);

afterEach(removeCheckouts);

// A pass succeeds after it sets a file aside, so without the check a test site would be built with rows missing.
test("a raw file the compaction cannot read fails the pack", async () => {
  const root = await makeFolder();
  const written = await persistLedger({
    ledger: "feed-health", rowContract: FeedHealthRowContract, outputRoot: join(root, "state"),
    registryEntry: { name: "feed-health", family: "feed-health", grain: "raw-and-compact", lifecycle_status: "active", prefix: ["feed-health"] },
    ledgerSettings: { format: "parquet", compression_raw: "snappy", compression_compact: "snappy" },
    writerContext: { run_id: "2026-09-20-1", attempt: 1, job: "plan", pipeline_name: null, task_name: null, shard: 0, producer: "tests.pack", git_sha: GIT_SHA },
    period: { tier: "raw", covers: "2026-09-20" },
    rows: [FeedHealthRowContract.schema.parse({
      run_id: "2026-09-20-1", date: "2026-09-20", feed_id: "example", checked_at: "2026-09-20T01:00:00Z", outcome: "ok",
    })],
  });
  if (written.status !== "written") throw new Error("the raw file was not written");
  await writeFile(join(root, "state", written.files[0]!.path), "not a ledger file");

  const pack = packFixtureLedgers({ root, ledgers: ["feed-health"], today: "2026-09-23", runId: "2026-09-23-1", gitSha: GIT_SHA, maxPeriods: 100 });

  await expect(pack).rejects.toThrow("packing feed-health set aside state/raw/feed-health/2026/09/20/");
  expect(existsSync(join(root, "config"))).toBe(false);
});
