/** Does one manifest entry derive the same paths, scope and writer on both sides of the hand-off? */
import { expect, test } from "bun:test";
import { HOST_FINGERPRINT_PRODUCER } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { deriveWorkReceipt } from "../src/derive-work-receipt-scopes";

const catalog = parseLedgerCatalog(await Bun.file(new URL("../../../config/ledgers.json", import.meta.url)).json());
const writer = {
  run_id: "2026-12-21-123", attempt: 1, pipeline_name: "digest", task_name: "work", job: "work", shard: 3,
  producer: "services.digest_worker", git_sha: "a".repeat(40),
} as const;
const fileId = "0190b1c2-3d4e-8f5a-9b6c-7d8e9f0a1b2c";
const derive = (scope: string, id: string | null) =>
  deriveWorkReceipt({ catalog, date: "2026-12-21", writer, entry: { scope, fileId: id } });

test("each scope kind derives its own root, directory, writer and flat member name", () => {
  const day = "2026/12/21";
  expect(derive("item-health", fileId)).toMatchObject({
    receipt: {
      sourcePath: `state/raw/item-health/${day}/${fileId}.parquet`,
      targetPath: `state/raw/item-health/${day}/${fileId}.parquet`,
    },
    scope: { paths: [`state/raw/item-health/${day}`], writer: { producer: "stages.record" } },
    member: `${fileId}.parquet`,
  });
  expect(derive("host-fingerprint", fileId)).toMatchObject({
    receipt: {
      sourcePath: `performance/raw/host-fingerprint/${day}/${fileId}.parquet`,
      targetPath: `state/raw/host-fingerprint/${day}/${fileId}.parquet`,
    },
    scope: { paths: [`state/raw/host-fingerprint/${day}`], writer: { producer: HOST_FINGERPRINT_PRODUCER } },
  });
  expect(derive("serve-summarizer", fileId).scope).toMatchObject({
    paths: [`state/raw/task-performance/${day}/${fileId}.parquet`],
    writer: { task_name: "serve-summarizer", job: null },
  });
  expect(derive(`visual-design-attempts:${"c".repeat(64)}`, fileId).scope).toMatchObject({
    paths: [`state/raw/visual-design-attempts/${day}/${fileId}.parquet`],
    writer: { pipeline_name: null, task_name: null },
  });
  expect(derive("traces", null)).toMatchObject({
    receipt: { sourcePath: "performance/traces/2026/12/21/2026-12-21-123-1-work-03.jsonl" },
    member: "trace.jsonl",
  });
});

test("a scope outside the registered Work scopes, a bad file id and a trace file id are refused", () => {
  expect(() => derive("feed-health", fileId)).toThrow("Unregistered Work receipt scope");
  expect(() => derive("item-health", "not-a-file-id")).toThrow();
  expect(() => derive("item-health", null)).toThrow();
  expect(() => derive("traces", fileId)).toThrow("no file id");
});
