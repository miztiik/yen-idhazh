/** Reads the original ledger envelope from Parquet footer metadata. */
import {
  FileEnvelopeSchema, FOOTER_METADATA_KEYS, OPTIONAL_FOOTER_METADATA_KEYS, validateEnvelopeContainer,
} from "@idhazh/common-contracts";
import { readParquetFooter } from "./read-verified-table";

const decimal = (cell: string | undefined) => cell !== undefined && /^\d+$/.test(cell) ? Number(cell) : undefined;

export function decodeLedgerEnvelope(values: ReadonlyMap<string, string>, container: "parquet" | "json") {
  return validateEnvelopeContainer(FileEnvelopeSchema.parse({
    version: values.get("envelope_version"), row_schema_version: values.get("schema_version"),
    tier: values.get("tier"), ledger: values.get("ledger"), covers: values.get("covers"),
    period: values.get("period") ?? null, written_at_ms: decimal(values.get("written_at_ms")),
    identity: {
      run_id: values.get("run_id"), attempt: decimal(values.get("attempt")), job: values.get("job") ?? null,
      pipeline_name: values.get("pipeline_name") ?? null, task_name: values.get("task_name") ?? null,
      shard: decimal(values.get("shard")), producer: values.get("producer"), git_sha: values.get("git_sha"),
    },
    unit_id: values.get("unit_id"), file_id: values.get("file_id"), content_sha256: values.get("content_sha256"),
    writer: values.get("writer"), writer_version: values.get("writer_version"), compression: values.get("compression"),
    built_from: values.has("built_from") ? decimal(values.get("built_from")) : null,
  }), container);
}

export function readLedgerParquetEnvelope(bytes: Uint8Array, failure: (message: string, cause?: unknown) => Error) {
  const values = readParquetFooter(bytes, FOOTER_METADATA_KEYS, OPTIONAL_FOOTER_METADATA_KEYS, failure);
  return decodeLedgerEnvelope(values, "parquet");
}
