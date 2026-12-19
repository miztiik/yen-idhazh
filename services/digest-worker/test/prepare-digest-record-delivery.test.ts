import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { EvalRowSchema, EVAL_ROW_VERSION } from "@idhazh/common-contracts/schemas/eval-row";
import { ItemHealthRowSchema, ITEM_HEALTH_ROW_VERSION } from "@idhazh/common-contracts/schemas/item-health-row";
import { persistLedger } from "@idhazh/ledger-file-writer";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import { prepareDigestRecordDelivery } from "../src/prepare-digest-record-delivery";

const date = "2026-12-19";
const runId = `${date}-1`;
const shard = 3;
const workerWriter = {
  run_id: runId,
  attempt: 1,
  job: "work",
  pipeline_name: "digest",
  task_name: "work",
  shard,
  producer: "stages.work",
  git_sha: "a".repeat(40),
};
const recordWriter = { ...workerWriter, producer: "stages.record" };

const catalog = parseLedgerCatalog({
  families: [
    {
      name: "digest",
      lifecycle_status: "active",
      description: "Digest ledgers",
      onboarded: "2026-01-01",
      ledgers: [
        { name: "item-health", grain: "raw-and-compact", prefix: ["digest", "item-health"], publish_to_data_explorer: false },
        { name: "summary-quality-evals", grain: "raw-and-compact", prefix: ["digest", "summary-quality-evals"], publish_to_data_explorer: false },
        { name: "visual-design-attempts", grain: "raw-and-compact", prefix: ["digest", "visual-design-attempts"], publish_to_data_explorer: false },
      ],
    },
  ],
});

const registrations = {
  "item-health": {
    name: "item-health",
    family: "digest",
    grain: "raw-and-compact" as const,
    lifecycle_status: "active" as const,
    prefix: ["digest", "item-health"],
  },
  "summary-quality-evals": {
    name: "summary-quality-evals",
    family: "digest",
    grain: "raw-and-compact" as const,
    lifecycle_status: "active" as const,
    prefix: ["digest", "summary-quality-evals"],
  },
};

const temporaryRoots: string[] = [];

async function persistedReceipts(): Promise<{ stateRoot: string; receipts: PersistedLedgerFile[] }> {
  const stateRoot = join(import.meta.dir, `.record-delivery-${randomUUID()}`);
  temporaryRoots.push(stateRoot);
  await mkdir(stateRoot);
  const url = "https://example.test/receipt";
  const urlKey = deriveUrlKey(url);
  const itemId = deriveDigestItemId(urlKey);
  const health = ItemHealthRowSchema.parse({
    date,
    run_id: runId,
    item_id: itemId,
    url_key: urlKey,
    canonical_url: url,
    source_id: "feed-a",
    vertical: null,
    stage: "publish",
    outcome: "ok",
    source_chars: 20,
    source_words: 4,
    source_words_before_cap: 4,
    machine_shard: shard,
    machine_job: "work",
  });
  const evaluation = EvalRowSchema.parse({
    date,
    run_id: runId,
    item_id: itemId,
    url_key: urlKey,
    source_url: url,
    title: "Record receipt",
    vertical: null,
    model_id: "digest-model",
    summary_attempt: 1,
    hhem: 0.9,
    hhem_full: 0.8,
    hhem_delta: 0.1,
    truncation_flagged: false,
    compression: 0.5,
    band: "high",
    source_words_before_cap: 4,
    source_words: 4,
    summary_words: 2,
    pipeline_fingerprint: null,
    output_digest: "b".repeat(64),
    scorer_version: "recorded-scorer",
    scored_at: "2026-12-19T12:00:00Z",
    score_ms: 4,
  });
  const common = {
    outputRoot: stateRoot,
    ledgerSettings: {
      format: "parquet" as const,
      compression_raw: "snappy" as const,
      compression_compact: "snappy" as const,
    },
    writerContext: recordWriter,
    period: { tier: "raw" as const, covers: date },
  };
  const [healthResult, evalResult] = await Promise.all([
    persistLedger({
      ...common,
      ledger: "item-health",
      rowContract: { schema: ItemHealthRowSchema, schemaVersion: ITEM_HEALTH_ROW_VERSION },
      registryEntry: registrations["item-health"],
      rows: [health],
    }),
    persistLedger({
      ...common,
      ledger: "summary-quality-evals",
      rowContract: { schema: EvalRowSchema, schemaVersion: EVAL_ROW_VERSION },
      registryEntry: registrations["summary-quality-evals"],
      rows: [evaluation],
    }),
  ]);
  if (healthResult.status !== "written" || evalResult.status !== "written") {
    throw new Error("Persisting the test's actual Record inputs did not write both ledgers");
  }
  return { stateRoot, receipts: [...healthResult.files, ...evalResult.files] };
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

describe("prepareDigestRecordDelivery", () => {
  test("verifies retained Record files and separates logical receipt digests from byte hashes", async () => {
    const { stateRoot, receipts } = await persistedReceipts();
    const plan = await prepareDigestRecordDelivery({
      stateRoot,
      baseCommit: "c".repeat(40),
      catalog,
      writer: workerWriter,
      date,
      shard,
      receipts,
    });

    expect(plan.files).toEqual(receipts.map(receipt => ({
      source_path: receipt.path,
      target_path: `state/${receipt.path}`,
    })));
    expect(plan.permittedPaths).toEqual([
      "state/raw/digest/item-health",
      "state/raw/digest/summary-quality-evals",
    ]);
    expect(plan.completedFiles.map(file => file.receipt)).toEqual(receipts);
    for (const [index, completed] of plan.completedFiles.entries()) {
      const bytes = await readFile(join(stateRoot, ...completed.source_path.split("/")));
      const actualHash = createHash("sha256").update(bytes).digest("hex");
      expect(completed.file_sha256).toBe(actualHash);
      expect(completed.file_sha256).toBe(plan.verifiedBatch.files[index]!.sha256);
      expect(completed.file_sha256).not.toBe(completed.receipt.content_sha256);
      expect(completed.writer).toEqual(recordWriter);
      expect(completed.date).toBe(date);
      expect(completed.shard).toBe(shard);
      expect(completed.row_count).toBe(completed.receipt.row_count);
    }
  });

  test("rejects mismatched writer, date, shard, count and destination ledger", async () => {
    const { stateRoot, receipts } = await persistedReceipts();
    const receipt = receipts[0]!;
    const prepare = (overrides: Partial<Parameters<typeof prepareDigestRecordDelivery>[0]> = {}) =>
      prepareDigestRecordDelivery({
        stateRoot,
        baseCommit: "c".repeat(40),
        catalog,
        writer: workerWriter,
        date,
        shard,
        receipts: [receipt],
        ...overrides,
      });

    await expect(prepare({
      writer: { ...workerWriter, git_sha: "d".repeat(40) },
    })).rejects.toThrow("does not match its verified file, writer or row count");
    await expect(prepare({ date: "2026-12-18" })).rejects.toThrow("covers 2026-12-19, expected 2026-12-18");
    await expect(prepare({ shard: shard + 1 })).rejects.toThrow("writer differs from the Work shard");
    await expect(prepare({
      receipts: [{ ...receipt, row_count: receipt.row_count + 1 }],
    })).rejects.toThrow("does not match its verified file, writer or row count");
    await expect(prepare({
      receipts: [{ ...receipt, path: "raw/digest/unregistered/2026/12/19/file.parquet" }],
    })).rejects.toThrow("outside its registered delivery ledgers");
  });
});
