import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCloudEvent, createRootContext } from "@idhazh/common-contracts";
import { PreparedBatchDeliveryError } from "@idhazh/data-delivery";
import { ENCODER_VERSION } from "../../text-encoder/src/declare-encoder-contracts";
import { SEARCH_VERSION } from "../../text-encoder/src/declare-search-contracts";
import {
  describeDigestPublisherRoutes, DIGEST_PUBLISH_VERSION, PublishDigestReceiptSchema,
  PublishDigestRefusalSchema, PublishDigestRequestSchema, PublishDigestResultSchema,
} from "../src/declare-publisher-contracts";
import {
  createPublisherCompletedEvent, createPublisherFailedEvent, PublisherSiteBudgetEventSchema, readPublisherEvent,
} from "../src/create-publisher-event";
import { createPublisherReceipt } from "../src/create-publisher-receipt";
import { decodePublisherDiagnostic } from "../src/decode-publisher-diagnostic";
import { readDeliveryRefusal } from "../src/read-delivery-refusal";
import { writePublisherReceipt } from "../src/write-publisher-receipt";

test("the command accepts only current, retained or an exact independent handoff", () => {
  expect(PublishDigestRequestSchema.safeParse({ source: "current", mode: "publish" }).success).toBe(true);
  expect(PublishDigestRequestSchema.safeParse({ source: "retained", source_run_id: "21", mode: "check-only" }).success).toBe(true);
  const plan = { run_id: "21", attempt: 1, artifact_id: "25", archive_sha256: "a".repeat(64) };
  const work = { run_id: "28", attempt: 2, artifact_id: "30", archive_sha256: "b".repeat(64) };
  const handoff = { source: "handoff", mode: "check-only", plan, work };
  expect(PublishDigestRequestSchema.safeParse(handoff).success).toBe(true);
  for (const command of [
    { source: "current", mode: "check-only" },
    { source: "current", mode: "publish", path: "other" },
    { source: "retained", source_run_id: "021", mode: "publish" },
    { source: "retained", source_run_id: "1", mode: "restore-only" },
    { source: "handoff", mode: "publish", plan },
    { ...handoff, mode: "publish", candidate: "checked-candidate" },
    { ...handoff, work: { ...work, attempt: "2" } },
  ]) expect(PublishDigestRequestSchema.safeParse(command).success).toBe(false);
});

test("a result distinguishes private checks from observed publication and reconciles counts", () => {
  const result = {
    version: DIGEST_PUBLISH_VERSION, status: "landed", date: "2026-12-19", source_run_id: "21",
    source_attempt: 2, source_revision: "a".repeat(40), items_planned: 3, items_published: 1,
    items_failed: 1, observed_tip: "b".repeat(40), receipt_sha256: "c".repeat(64),
  };
  expect(PublishDigestResultSchema.safeParse(result).success).toBe(true);
  expect(PublishDigestResultSchema.safeParse({ ...result, status: "checked-only", observed_tip: null }).success).toBe(true);
  expect(PublishDigestResultSchema.safeParse({ ...result, observed_tip: null }).success).toBe(false);
  expect(PublishDigestResultSchema.safeParse({ ...result, items_failed: 3 }).success).toBe(false);
  expect(PublishDigestResultSchema.safeParse({ ...result, source_revision: "a".repeat(41) }).success).toBe(false);
});

test("an unconfirmed push retains its candidate without claiming a landed result", () => {
  const refusal = {
    version: DIGEST_PUBLISH_VERSION, status: "refused", code: "UNCONFIRMED", candidate_commit: "a".repeat(40),
  };
  expect(PublishDigestRefusalSchema.safeParse(refusal).success).toBe(true);
  expect(PublishDigestRefusalSchema.safeParse({ ...refusal, candidate_commit: undefined }).success).toBe(false);
  expect(PublishDigestRefusalSchema.safeParse({ ...refusal, code: "CANCELLED" }).success).toBe(false);
  expect(PublishDigestRefusalSchema.safeParse({ ...refusal, candidate_commit: "invalid" }).success).toBe(false);
});

test("delivery failures distinguish retry, cancellation and an unconfirmed attempted push", () => {
  const error = (code: ConstructorParameters<typeof PreparedBatchDeliveryError>[1], pushes: number, candidate: string | null = null) =>
    new PreparedBatchDeliveryError("delivery error", code, null, pushes, [], candidate);
  expect(readDeliveryRefusal(error("base_moved", 1))).toBeNull();
  expect(readDeliveryRefusal(error("cancelled", 0))?.code).toBe("CANCELLED");
  expect(readDeliveryRefusal(error("unconfirmed", 1, "b".repeat(40)))).toMatchObject({
    code: "UNCONFIRMED", candidate_commit: "b".repeat(40),
  });
  expect(() => readDeliveryRefusal(error("unconfirmed", 1))).toThrow("no attempted candidate");
  expect(() => readDeliveryRefusal(error("cancelled", 1))).toThrow("cannot hide");
  expect(() => readDeliveryRefusal(new Error("other"))).toThrow("other");
});

test("receipt paths are sorted, unique and cannot name both a write and a deletion", () => {
  const receipt = {
    version: DIGEST_PUBLISH_VERSION,
    writer: { run_id: "2026-12-19-21", attempt: 1, job: "assemble", shard: 0, producer: "digest", git_sha: "a".repeat(40) },
    base_commit: "a".repeat(40),
    writes: [{ path: "state/a", sha256: "b".repeat(64), kind: "add" }],
    deletions: [{ path: "state/b", baseline: { mode: "100644", oid: "c".repeat(40) } }],
  };
  expect(PublishDigestReceiptSchema.safeParse(receipt).success).toBe(true);
  expect(PublishDigestReceiptSchema.safeParse({ ...receipt, writes: [receipt.writes[0], receipt.writes[0]] }).success).toBe(false);
  expect(PublishDigestReceiptSchema.safeParse({ ...receipt, deletions: [{ ...receipt.deletions[0], path: "state/a" }] }).success).toBe(false);
  expect(PublishDigestReceiptSchema.safeParse({ ...receipt, deletions: [{ path: "state/b", baseline: { mode: "100755", oid: "c".repeat(40) } }] }).success).toBe(false);
});

test("receipt identifies the prepared writes and deletions without exposing source paths", () => {
  const writer = { run_id: "2026-12-19-21", attempt: 1, job: "assemble", shard: 0, producer: "digest", git_sha: "a".repeat(40) };
  const batch = {
    base_commit: "a".repeat(40),
    operations: [
      { kind: "replace", path: "state/z", source_path: "private/z", sha256: "b".repeat(64), baseline: null },
      { kind: "delete", path: "state/d", baseline: { mode: "100644", oid: "c".repeat(40) } },
      { kind: "add", path: "state/a", source_path: "private/a", sha256: "d".repeat(64) },
    ],
  };
  const result = createPublisherReceipt({ writer, batch });
  expect(result.receipt.writes.map(write => write.path)).toEqual(["state/a", "state/z"]);
  expect(result.receipt.deletions[0]?.path).toBe("state/d");
  expect(result.bytes.toString()).not.toContain("private/");
  expect(result.sha256).toBe(createPublisherReceipt({
    writer, batch: { ...batch, operations: [...batch.operations].reverse() },
  }).sha256);
});

test("the retained receipt changes only after the next receipt is complete", async () => {
  const directory = await mkdtemp(join(tmpdir(), "publisher-receipt-"));
  const writer = { run_id: "2026-12-19-21", attempt: 1, job: "assemble", shard: 0, producer: "digest", git_sha: "a".repeat(40) };
  const first = createPublisherReceipt({ writer, batch: { base_commit: "a".repeat(40), operations: [] } });
  const second = createPublisherReceipt({ writer, batch: { base_commit: "b".repeat(40), operations: [] } });
  try {
    await writePublisherReceipt({ directory, receipt: first, signal: new AbortController().signal });
    const aborted = AbortSignal.abort(new Error("cancelled"));
    await expect(writePublisherReceipt({ directory, receipt: second, signal: aborted })).rejects.toThrow();
    expect(await readFile(join(directory, "publisher-receipt.json"))).toEqual(first.bytes);
    await writePublisherReceipt({ directory, receipt: second, signal: new AbortController().signal });
    expect(await readFile(join(directory, "publisher-receipt.json"))).toEqual(second.bytes);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the generated route schema names the publication, health and schema operations", () => {
  const document = describeDigestPublisherRoutes();
  expect(Object.keys(document.paths)).toHaveLength(3);
  expect(document.components.schemas.PublishDigestRequest).toBeDefined();
});

test("publication events carry counts and trace context but no input or delivery capability", () => {
  const context = createRootContext();
  const result = {
    version: DIGEST_PUBLISH_VERSION, status: "landed" as const, date: "2026-12-19", source_run_id: "21",
    source_attempt: 2, source_revision: "a".repeat(40), items_planned: 3, items_published: 1,
    items_failed: 1, observed_tip: "b".repeat(40), receipt_sha256: "c".repeat(64),
  };
  const completed = createPublisherCompletedEvent({ context, result, duration_ms: 10 });
  expect(readPublisherEvent(completed)).toEqual(completed);
  expect(JSON.stringify(completed)).not.toContain(result.receipt_sha256);
  expect(JSON.stringify(completed)).not.toContain(result.source_revision);
  const failed = createPublisherFailedEvent({ context, code: "CHECK", duration_ms: 5 });
  expect(readPublisherEvent(failed)).toEqual(failed);
  expect(() => readPublisherEvent({
    ...completed, traceparent: completed.traceparent?.replace(/^(00-)[a-f0-9]{32}/, `$1${"1".repeat(32)}`),
  })).toThrow();
});

test("the supervisor forwards typed site warnings and cleanup or gate failures without raw output", () => {
  const context = createRootContext();
  const warning = {
    code: "PUBLISHER_SITE_BUDGET_WARNING", size_mb: 820, budget_mb: 800, headroom_mb: 204,
  };
  const decoded = decodePublisherDiagnostic(warning, context);
  if (decoded.kind !== "native_event") throw new Error("Expected a structured site budget event");
  const event = decoded.createEvent("/services/digest-publisher");
  expect(PublisherSiteBudgetEventSchema.safeParse(event).success).toBe(true);
  expect(event.data).toMatchObject({ ...warning, severity: "warning", context });
  expect(decodePublisherDiagnostic({ ...warning, output: "private process output" }, context)).toEqual({
    kind: "invalid",
  });
  expect(decodePublisherDiagnostic({ code: "PUBLISHER_SOURCE_CLEANUP_FAILED" }, context)).toMatchObject({
    kind: "event", data: { severity: "warning", code: "PUBLISHER_SOURCE_CLEANUP_FAILED" },
  });
  expect(decodePublisherDiagnostic({ code: "PUBLISHER_WORK_EVIDENCE_NOT_LANDED" }, context)).toMatchObject({
    kind: "event", data: { severity: "warning", code: "PUBLISHER_WORK_EVIDENCE_NOT_LANDED" },
  });
  expect(decodePublisherDiagnostic({ code: "PUBLISHER_WORK_EVIDENCE_REFUSED" }, context)).toMatchObject({
    kind: "event", data: { severity: "warning", code: "PUBLISHER_WORK_EVIDENCE_REFUSED" },
  });
  expect(decodePublisherDiagnostic({ code: "PUBLISHER_SITE_CHECK_FAILED", exit_code: 3 }, context)).toMatchObject({
    kind: "event", data: { severity: "error", code: "PUBLISHER_SITE_CHECK_FAILED", exit_code: 3 },
  });
  expect(decodePublisherDiagnostic({ event: "optional_corpus_group_dropped", code: "cutoff" }, context)).toMatchObject({
    kind: "event", data: { severity: "warning", code: "PUBLISHER_CORPUS_CUTOFF" },
  });
});

test("the supervisor forwards the events of the servers the Publisher runs and its own file warnings", () => {
  const context = createRootContext();
  const relayed = [
    { source: "/services/cluster-stories", type: "cluster-stories.request", data: { phase: "completed", articles: 2 } },
    { source: "/services/text-encoder", type: "text-encoder.lifecycle", data: { version: ENCODER_VERSION, phase: "ready" } },
    { source: "/services/text-encoder/search-encoder", type: "search-encoder.lifecycle", data: { version: SEARCH_VERSION, phase: "started" } },
    { source: "/services/host-probes", type: "host_probe_completed", data: { operation: "sample", outcome: "handled" } },
  ].map(input => createCloudEvent({ ...input, context, parseData: value => value }));
  for (const event of [...relayed, {
    event: "published-history-file-skipped", day: "2026-12-20",
    path: "state/compact/published/2026/12.parquet", reason: "unreadable-ledger-file",
  }, {
    event: "day-metrics-ledger-read", ledger: "item-health", date: "2026-12-20", kind: "settled-cell",
    path: "raw/item-health/2026/12/20", cell: "machine_job",
  }, {
    event: "console-band-host-evidence", ledger: "host-fingerprint", day: "2026-12-20", kind: "index-missing",
    path: "compact/host-fingerprint/index/daily.json",
  }, { event: "search-index.incompatible-embeddings", date: "2026-12-20", model_id: "earlier-model", dimensions: 384, dtype: "int8" },
  { event: "search-index.invalid-vector", date: "2026-12-20", item_id: "item-1", dimensions: 768 },
  { event: "ledger_write_skipped", ledger: "published", family: "published", lifecycle_status: "paused", row_count: 1 },
  ]) expect(decodePublisherDiagnostic(event, context).kind).toBe("native_event");
});
