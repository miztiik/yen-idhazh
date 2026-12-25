/** Does the Work receipts manifest refuse a missing file id and two files in one scope? */
import { expect, test } from "bun:test";
import { WORK_RECEIPTS_MANIFEST_VERSION, WorkReceiptsManifestSchema } from "../src/schemas/work-receipts-manifest.schema";

const writer = {
  run_id: "2026-12-21-123", attempt: 1, pipeline_name: "digest", task_name: "work", job: "work", shard: 0,
  producer: "services.digest_worker", git_sha: "a".repeat(40),
};
const fileId = "0190b1c2-3d4e-8f5a-9b6c-7d8e9f0a1b2c";
const sha256 = "b".repeat(64);
const manifest = (files: unknown[]) => ({ version: WORK_RECEIPTS_MANIFEST_VERSION, date: "2026-12-21", writer, files });

test("a Work receipts manifest names one file per scope and only the trace has no file id", () => {
  expect(WorkReceiptsManifestSchema.safeParse(manifest([
    { scope: "item-health", file_id: fileId, sha256 },
    { scope: "traces", file_id: null, sha256 },
  ])).success).toBe(true);
  expect(WorkReceiptsManifestSchema.safeParse(manifest([{ scope: "item-health", file_id: null, sha256 }])).success).toBe(false);
  expect(WorkReceiptsManifestSchema.safeParse(manifest([{ scope: "traces", file_id: fileId, sha256 }])).success).toBe(false);
  expect(WorkReceiptsManifestSchema.safeParse(manifest([
    { scope: "item-health", file_id: fileId, sha256 },
    { scope: "item-health", file_id: "0190b1c2-3d4e-8f5a-9b6c-7d8e9f0a1b2d", sha256 },
  ])).success).toBe(false);
});
