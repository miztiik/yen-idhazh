/** Does the Work evidence index accept only the current stamp and shard references bound to its own attempt? */
import { expect, test } from "bun:test";
import { createRootContext } from "../src/create-operation-context";
import {
  DIGEST_STAGE_EVIDENCE_VERSION, DigestWorkEvidenceSchema,
} from "../src/schemas/digest-stage-evidence.schema";

const date = "2026-12-21";
const reference = (id: string, run = "29", attempt = 2) => ({
  run_id: run, attempt, artifact_id: id, archive_sha256: "c".repeat(64),
});
const evidence = (shards: unknown[], version: string = DIGEST_STAGE_EVIDENCE_VERSION) => ({
  version, date,
  writer: {
    run_id: `${date}-29`, attempt: 2, git_sha: "a".repeat(40), pipeline_name: "digest", job: "seal-work",
    task_name: "seal-work", shard: 0, producer: "services.digest_worker",
  },
  trace: createRootContext(),
  plan: reference("5", "17", 1),
  selection_sha256: "d".repeat(64),
  shards,
});
const shard = (index: number, artifact: unknown, receipts: unknown) => ({ shard: index, outcome: "success", artifact, receipts });

test("a shard names its receipts archive or null, and the index accepts only the current stamp", () => {
  expect(DigestWorkEvidenceSchema.safeParse(evidence([
    shard(0, reference("10"), reference("11")), shard(1, null, null),
  ])).success).toBe(true);
  expect(DigestWorkEvidenceSchema.safeParse(evidence([shard(0, reference("10"), reference("11"))], "2026-12-20")).success)
    .toBe(false);
  const withoutReceipts = { shard: 0, outcome: "success", artifact: reference("10") };
  expect(DigestWorkEvidenceSchema.safeParse(evidence([withoutReceipts])).success).toBe(false);
});

test("a receipts archive must belong to this Work attempt and be a different archive", () => {
  for (const receipts of [reference("11", "30"), reference("11", "29", 3), reference("10")]) {
    expect(DigestWorkEvidenceSchema.safeParse(evidence([shard(0, reference("10"), receipts)])).success).toBe(false);
  }
});
