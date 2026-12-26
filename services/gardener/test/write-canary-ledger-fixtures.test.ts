import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, expect } from "bun:test";
import { ItemHealthRowContract } from "@idhazh/common-contracts";
import { runCanaryLedgerFixtureRequest } from "../src/write-canary-ledger-fixtures";
import { packCensus, storedCensusRow, writeCensusIndex } from "./build-item-health-census";

const DAY = "2026-08-20";
const row = ItemHealthRowContract.schema.parse({
  version: ItemHealthRowContract.schemaVersion,
  date: DAY,
  run_id: `${DAY}-1`,
  item_id: "ai-0001",
  url_key: "a".repeat(64),
  canonical_url: "https://canary.example.com/item",
  vertical: "ai",
  source_id: "canary",
  stage: "publish",
  outcome: "ok",
});
const otherDay = ItemHealthRowContract.schema.parse({
  ...row,
  date: "2026-08-21",
  run_id: "2026-08-21-1",
  item_id: "ai-0002",
  url_key: "b".repeat(64),
  canonical_url: "https://canary.example.com/other-item",
});
const writer = {
  run_id: `${DAY}-1`, attempt: 1, job: "assemble" as const,
  pipeline_name: null, task_name: null, shard: 0,
  producer: "tests.canary-ledger-fixtures", git_sha: "0".repeat(40),
};

test("the canary ledger bridge validates, persists and settles real rows", async () => {
  const root = await mkdtemp(join(tmpdir(), "canary-ledger-bridge-"));
  const state = join(root, "state");
  const request = {
    operation: "write",
    state_root: state,
    files: [{ ledger: "item-health", covers: DAY, writer, rows: [row] }],
  };

  const written = await runCanaryLedgerFixtureRequest(request);
  expect(written).toMatchObject({ operation: "write", filed: 1 });
  if (written.operation !== "write") throw new Error("the bridge did not write");
  expect(written.files).toHaveLength(1);
  expect(written.files[0]?.path).toMatch(
    /^raw\/item-health\/2026\/08\/20\/[0-9a-f-]+\.parquet$/,
  );

  const read = await runCanaryLedgerFixtureRequest({
    operation: "read", state_root: state, ledger: "item-health", days: [DAY],
  });
  if (read.operation !== "read") throw new Error("the bridge did not read");
  expect(read.rows).toHaveLength(1);
  expect(read.rows[0]?.row).toEqual(row);
  expect(read.rows[0]?.identity).toMatchObject({
    ledger: "item-health", covers: DAY, run_id: writer.run_id, attempt: 1,
  });
});

test("the canary ledger bridge reads only the named day from a monthly compact file", async () => {
  const root = await mkdtemp(join(tmpdir(), "canary-ledger-bridge-"));
  const month = await packCensus(root, {
    period: "monthly",
    covers: "2026-08",
    rows: [storedCensusRow(row), storedCensusRow(otherDay)],
  });
  await writeCensusIndex(root, "monthly", [month.entry]);

  const read = await runCanaryLedgerFixtureRequest({
    operation: "read", state_root: join(root, "state"), ledger: "item-health", days: [DAY],
  });
  if (read.operation !== "read") throw new Error("the bridge did not read");
  expect(read.rows.map(held => held.identity.covers)).toEqual([DAY]);
  expect(read.rows.map(held => held.row)).toEqual([row]);
});

test("the canary ledger bridge refuses duplicate keys before writing", async () => {
  const state = join(await mkdtemp(join(tmpdir(), "canary-ledger-bridge-")), "state");
  await expect(runCanaryLedgerFixtureRequest({
    operation: "write",
    state_root: state,
    files: [{
      ledger: "item-health", covers: DAY, writer, rows: [row, row],
    }],
  })).rejects.toThrow("duplicate item-health fixture key");
  await expect(Bun.file(join(
    state, "raw", "item-health", "2026", "08", "20",
  )).exists()).resolves.toBe(false);
});

test("the canary ledger bridge refuses a row outside its declared schema", async () => {
  const state = join(await mkdtemp(join(tmpdir(), "canary-ledger-bridge-")), "state");
  await expect(runCanaryLedgerFixtureRequest({
    operation: "write",
    state_root: state,
    files: [{
      ledger: "item-health", covers: DAY, writer,
      rows: [{ ...row, item_id: "" }],
    }],
  })).rejects.toThrow("item-health fixture row breaks its declared contract");
});

test("run shards take a repeated run's latest number from the given digest root", async () => {
  const root = await mkdtemp(join(tmpdir(), "canary-ledger-bridge-"));
  const manifest = JSON.stringify({
    date: DAY, runs: [1, 3, null].map((shards) => ({ run_id: `${DAY}-1`, shards })),
  });
  const path = join(root, "digest", "2026", "08", "20", "run.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, manifest);
  const state = join(root, "state");

  await runCanaryLedgerFixtureRequest({
    operation: "write-run-shards", digest_root: join(root, "digest"), state_root: state, days: [DAY], writer,
  });

  const read = await runCanaryLedgerFixtureRequest({
    operation: "read", state_root: state, ledger: "run-shards", days: [DAY],
  });
  if (read.operation !== "read") throw new Error("the bridge did not read");
  expect(read.rows.map(held => held.row)).toEqual([expect.objectContaining({ run_id: `${DAY}-1`, shards: 3 })]);
  expect(await readFile(path, "utf8")).toBe(manifest);
});
