/** Which of its ledger, location, writer identity or readable version does one file envelope contradict, if any? */
import type { FileEnvelope } from "@idhazh/common-contracts";
import { createFileId } from "./uuid/file-id";
import { createUnitId } from "./uuid/unit-id";

export type EnvelopeMismatch =
  | "ledger" | "covers" | "period" | "tier" | "schema-version" | "unit-id" | "file-id" | "file-name";

export type ExpectedEnvelopeLocation = Readonly<{
  ledger: string;
  covers: string;
  /** Null names a raw file. */
  period: "daily" | "monthly" | "yearly" | null;
  /** The identifier a raw file's own name carries, when the caller knows it. */
  fileId?: string | undefined;
  /** The newest row schema stamp the caller can read. */
  maxSchemaVersion: string;
}>;

/** The first disagreement in the order a reader should report it, or undefined when the envelope fits. */
export function findEnvelopeMismatch(
  envelope: FileEnvelope, expected: ExpectedEnvelopeLocation,
): EnvelopeMismatch | undefined {
  const raw = expected.period === null;
  const writer = envelope.identity;
  const unit = createUnitId({
    ledger: expected.ledger,
    covers: expected.covers,
    runId: writer.run_id,
    job: writer.job,
    pipelineName: writer.pipeline_name,
    taskName: writer.task_name,
    shard: writer.shard,
    producer: writer.producer,
  });
  if (envelope.ledger !== expected.ledger) return "ledger";
  if (envelope.covers !== expected.covers) return "covers";
  if (envelope.period !== expected.period) return "period";
  if (envelope.tier !== (raw ? "raw" : "compact")) return "tier";
  if (envelope.row_schema_version > expected.maxSchemaVersion) return "schema-version";
  if (envelope.unit_id !== unit) return "unit-id";
  if (envelope.file_id !== createFileId({ unit, attempt: writer.attempt, writtenAtMs: envelope.written_at_ms })) {
    return "file-id";
  }
  if (raw && expected.fileId !== undefined && envelope.file_id !== expected.fileId) return "file-name";
  return undefined;
}
