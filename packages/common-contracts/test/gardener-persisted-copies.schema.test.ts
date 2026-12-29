/** Do the squash-main-history checkpoint and the publication receipt keep their persisted shapes? */
import { expect, test } from "bun:test";
import type { z } from "zod";
import {
  MAIN_HISTORY_SQUASH_CHECKPOINT_VERSION, MainHistorySquashCheckpointSchema, PUBLICATION_RECEIPT_VERSION, PublicationReceiptSchema,
} from "../src/index";

type Issue = { code: string; path: PropertyKey[] };
function issuesOf(schema: z.ZodType, value: unknown): Issue[] {
  const result = schema.safeParse(value);
  return result.success ? [] : result.error.issues.map(({ code, path }) => ({ code, path }));
}

test("a checkpoint with no last run reads as null, and an older stamp still reads", () => {
  expect(MainHistorySquashCheckpointSchema.parse({})).toEqual({ version: MAIN_HISTORY_SQUASH_CHECKPOINT_VERSION, last_run: null });
  expect(MainHistorySquashCheckpointSchema.parse({ last_run: "2026-12-06" })).toEqual({ version: "2026-12-06", last_run: "2026-12-06" });
  expect(MainHistorySquashCheckpointSchema.parse({ version: "2026-12-01", last_run: null }).version).toBe("2026-12-01");
  expect(issuesOf(MainHistorySquashCheckpointSchema, { version: "someday" })).toEqual([{ code: "invalid_format", path: ["version"] }]);
});

test("a checkpoint's last run is a real UTC calendar day", () => {
  for (const day of ["2024-02-29", "2026-12-31", "0001-01-01"]) {
    expect(issuesOf(MainHistorySquashCheckpointSchema, { last_run: day }), day).toEqual([]);
  }
  for (const day of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-01-00", "0000-01-01"]) {
    expect(issuesOf(MainHistorySquashCheckpointSchema, { last_run: day }), day).toEqual([{ code: "custom", path: ["last_run"] }]);
  }
  expect(issuesOf(MainHistorySquashCheckpointSchema, { last_run: "2026-12-6" })).toEqual([{ code: "invalid_format", path: ["last_run"] }]);
  expect(issuesOf(MainHistorySquashCheckpointSchema, { last_run: "2026-12-06T00:00:00Z" })).toEqual([{ code: "invalid_format", path: ["last_run"] }]);
  expect(issuesOf(MainHistorySquashCheckpointSchema, { last_run: "2026-12-06", cadence: 30 })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});

test("a checkpoint names its stamp, its reading rule and its one-line changelog", () => {
  const metadata = MainHistorySquashCheckpointSchema.meta() as { version: string; readCompatibility: string; changelog: object[] };
  expect(metadata.version).toBe(MAIN_HISTORY_SQUASH_CHECKPOINT_VERSION);
  expect(metadata.readCompatibility).toBe("Initial shape; missing last_run defaults to null.");
  expect(metadata.changelog).toEqual([{
    version: "2026-12-06", change: "Separate the history-cleanup stamp from the article snapshot.",
    why: "Only Gardener writes the history cadence.",
  }]);
});

const receiptSamples = ["completed", "completed-writes"];
test("the committed receipts load and keep their bytes", async () => {
  for (const name of receiptSamples) {
    const sample = await Bun.file(new URL(`../../../tests/fixtures/contracts/publication-receipt/${name}.json`, import.meta.url)).json();
    const receipt = PublicationReceiptSchema.parse(sample);
    expect(receipt).toEqual(sample);
    expect(Object.keys(receipt)).toEqual(["version", "identity", "writes"]);
  }
});

const identity = {
  run_id: "2026-10-09-123", attempt: 1, job: "plan", pipeline_name: null, task_name: null, shard: 0,
  producer: "tests.completed", git_sha: "9".repeat(40),
};
const writes = { "state/raw/seen/2026/10/09/completed.json": "a".repeat(64) };
const receipt = { version: "2026-10-09", identity, writes };

test("a receipt is evidence of exact completed writes, and only the current stamp reads", () => {
  expect(issuesOf(PublicationReceiptSchema, receipt)).toEqual([]);
  expect(PUBLICATION_RECEIPT_VERSION).toBe("2026-10-09");
  expect(PublicationReceiptSchema.parse({ version: "2026-10-09", identity }).writes).toEqual({});
  expect(issuesOf(PublicationReceiptSchema, { ...receipt, version: "2026-10-08" })).toEqual([{ code: "invalid_value", path: ["version"] }]);
  expect(issuesOf(PublicationReceiptSchema, { identity, writes })).toEqual([{ code: "invalid_value", path: ["version"] }]);
});

test("a receipt names writes by relative path and full digest, and carries the writer's own identity", () => {
  for (const path of ["../outside", "/abs", "a\\b", "state//x", ""]) {
    expect(issuesOf(PublicationReceiptSchema, { ...receipt, writes: { [path]: "a".repeat(64) } }), path)
      .toEqual([{ code: "invalid_key", path: ["writes", path] }]);
  }
  for (const digest of ["a".repeat(63), "A".repeat(64), "z".repeat(64), ""]) {
    expect(issuesOf(PublicationReceiptSchema, { ...receipt, writes: { "state/x": digest } }), digest)
      .toEqual([{ code: "invalid_format", path: ["writes", "state/x"] }]);
  }
  expect(issuesOf(PublicationReceiptSchema, { version: "2026-10-09", writes })).toEqual([{ code: "invalid_type", path: ["identity"] }]);
  expect(issuesOf(PublicationReceiptSchema, { ...receipt, identity: { ...identity, git_sha: "short" } }).map(issue => issue.path))
    .toEqual([["identity", "git_sha"]]);
  expect(issuesOf(PublicationReceiptSchema, { ...receipt, extra: true })).toEqual([{ code: "unrecognized_keys", path: [] }]);
});

test("a receipt declares its stamp, its reading rule and its changelog", () => {
  const metadata = PublicationReceiptSchema.meta() as { version: string; readCompatibility: string; changelog: object[] };
  expect(metadata.version).toBe(PUBLICATION_RECEIPT_VERSION);
  expect(metadata.readCompatibility.startsWith("current_only")).toBe(true);
  expect(metadata.changelog).toEqual([{
    version: "2026-10-09", change: "Declare exact completed-write evidence.",
    why: "Publication checks completed bytes independently of declared permissions.",
  }]);
});
