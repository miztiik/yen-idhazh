/** Write the existing JSONL span shape for real, closed native Work spans. */
import { createHash } from "node:crypto";
import { appendFile, lstat, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { createChildContext, DigestItemIdSchema, OperationMetadataSchema, RelPathSchema, Sha256Schema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { OperationMetadata, WriterIdentity } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { regularLedgerPath, writeAtomically } from "@idhazh/ledger-file-writer";
import { z } from "zod";
import { isMissingDigestMember } from "./read-digest-sealed-item";

const Token = z.string().max(64).regex(/^[a-z0-9][a-z0-9._:+-]*$/u);
const TraceId = z.string().regex(/^[a-f0-9]{32}$/u).refine(value => !/^0+$/u.test(value));
const SpanId = z.string().regex(/^[a-f0-9]{16}$/u).refine(value => !/^0+$/u.test(value));
const Span = z.strictObject({
  trace_id: TraceId,
  span_id: SpanId,
  parent_id: SpanId.nullable(),
  name: z.enum(["analyze", "score"]),
  kind: z.literal("span"),
  started_at: z.iso.datetime(),
  duration_ms: z.int().nonnegative(),
  attributes: z.strictObject({
    run_id: Token,
    shard: z.int().nonnegative(),
    item_id: DigestItemIdSchema.optional(),
    outcome: z.enum(["ok", "unreachable", "timed_out", "refused", "malformed", "error", "cancelled"]),
  }),
});
const TRACE_RECEIPT_PATH = "trace-receipt.json";
const TRACE_RECEIPT_VERSION = "2026-12-19";
const TRACE_LEDGER = "traces";
const TraceReceiptSchema = z.strictObject({
  version: z.literal(TRACE_RECEIPT_VERSION),
  writer: WriterIdentitySchema,
  source_path: RelPathSchema,
  target_path: RelPathSchema,
  file_sha256: Sha256Schema,
}).meta({
  version: TRACE_RECEIPT_VERSION,
  readCompatibility: "Read only the current Work launch's private receipt.",
  changelog: [{ version: TRACE_RECEIPT_VERSION, change: "Bind closed trace bytes to the Work writer." }],
});

export function digestTraceLifecycle(catalog: LedgerCatalog) {
  const entry = catalog.require(TRACE_LEDGER);
  const family = catalog.families.find(group => group.ledgers.includes(entry));
  if (family === undefined || entry.grain !== "tree" || entry.prefix !== TRACE_LEDGER) {
    throw new Error("Work traces require the registered trace tree");
  }
  return { family: family.name, status: family.lifecycle_status };
}

export async function readDigestTracingEnabled(configDirectory: string, enabled: boolean): Promise<boolean> {
  if (!enabled) return false;
  try {
    const catalog = parseLedgerCatalog(await Bun.file(join(configDirectory, "ledgers.json")).json());
    const { family, status } = digestTraceLifecycle(catalog);
    if (status === "active") return true;
    console.error(JSON.stringify({ event: "ledger_write_skipped", ledger: TRACE_LEDGER,
      family, lifecycle_status: status, row_count: 0 }));
  } catch {
    console.error(JSON.stringify({ event: "digest_trace_unavailable", stage: "registry" }));
  }
  return false;
}

export function digestTracePaths(writerInput: WriterIdentity) {
  const writer = WriterIdentitySchema.parse(writerInput);
  if (writer.job !== "work") throw new Error("Digest trace requires a Work writer");
  const [year, month, day] = writer.run_id.split("-");
  const name = `${writer.run_id}-${writer.attempt}-${writer.job}-${String(writer.shard).padStart(2, "0")}.jsonl`;
  const source_path = `${TRACE_LEDGER}/${year}/${month}/${day}/${name}`;
  return { source_path, target_path: `state/${source_path}` };
}

type TraceFiles = { writer: WriterIdentity; directory: string; assignedItemIds?: ReadonlySet<string> };

export async function verifyDigestTraceFile(input: TraceFiles) {
  const writer = WriterIdentitySchema.parse(input.writer);
  const paths = digestTracePaths(writer);
  let bytes: Buffer;
  try {
    const path = await regularLedgerPath(input.directory, paths.source_path, "file",
      () => new Error("Digest trace is not a regular file beneath its root"));
    bytes = await readFile(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const text = bytes.toString("utf8");
  if (!text.endsWith("\n")) throw new Error("Digest trace has an incomplete line");
  const spans = new Set<string>();
  for (const line of text.slice(0, -1).split("\n")) {
    const span = Span.parse(JSON.parse(line) as unknown);
    if (span.attributes.run_id !== writer.run_id || span.attributes.shard !== writer.shard
      || span.parent_id === span.span_id || spans.has(span.span_id)
      || (span.attributes.item_id !== undefined && !input.assignedItemIds?.has(span.attributes.item_id))) {
      throw new Error("Digest trace contains conflicting span evidence");
    }
    spans.add(span.span_id);
  }
  return { ...paths, file_sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function readTraceReceipt(directory: string) {
  try {
    const path = await regularLedgerPath(directory, TRACE_RECEIPT_PATH, "file",
      () => new Error("Digest trace receipt is not a private file"));
    return TraceReceiptSchema.parse(await Bun.file(path).json());
  } catch (error) {
    if (isMissingDigestMember(error)) return undefined;
    throw error;
  }
}

export async function readSealedDigestTrace(input: TraceFiles) {
  const receipt = await readTraceReceipt(input.directory);
  const raw = await verifyDigestTraceFile(input);
  if (!receipt && !raw) return undefined;
  if (!receipt || !raw || !isDeepStrictEqual(receipt, { ...raw, writer: input.writer, version: TRACE_RECEIPT_VERSION })) {
    throw new Error("Digest trace is not sealed for this exact Work execution");
  }
  return raw;
}

export function createDigestTrace(input: TraceFiles & {
  enabled: boolean; parent: OperationMetadata;
  reportError: (error: unknown) => void;
}) {
  const writer = WriterIdentitySchema.parse(input.writer);
  const parent = OperationMetadataSchema.parse(input.parent);
  const path = join(input.directory, ...digestTracePaths(writer).source_path.split("/"));
  return {
    async run<T extends { outcome: z.infer<typeof Span>["attributes"]["outcome"] }>(
      action: (operation: OperationMetadata) => Promise<T>,
      signal: AbortSignal,
      name: z.infer<typeof Span>["name"] = "analyze",
      itemId?: string,
    ): Promise<T> {
      const operation = createChildContext(parent);
      const started_at = new Date().toISOString();
      const started = performance.now();
      let outcome: z.infer<typeof Span>["attributes"]["outcome"] = "error";
      try {
        const result = await action(operation);
        outcome = signal.aborted ? "cancelled" : result.outcome;
        return result;
      } finally {
        if (input.enabled) {
          try {
            if (signal.aborted) outcome = "cancelled";
            const span = Span.parse({
              trace_id: operation.traceId, span_id: operation.spanId, parent_id: operation.parentSpanId,
              name, kind: "span", started_at,
              duration_ms: Math.max(0, Math.trunc(performance.now() - started)),
              attributes: { run_id: writer.run_id, shard: writer.shard, outcome, item_id: itemId },
            });
            if (itemId !== undefined && !input.assignedItemIds?.has(itemId)) {
              throw new Error("Digest trace item is outside the selected shard");
            }
            await mkdir(input.directory, { recursive: true });
            const root = await lstat(input.directory);
            if (!root.isDirectory() || root.isSymbolicLink()) throw new Error("Digest trace root is not a regular directory");
            let directory = input.directory;
            for (const part of digestTracePaths(writer).source_path.split("/").slice(0, -1)) {
              directory = join(directory, part);
              await mkdir(directory, { recursive: true });
              const info = await lstat(directory);
              if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Digest trace directory is not regular");
            }
            await verifyDigestTraceFile(input);
            await appendFile(path, `${JSON.stringify(span)}\n`, { flag: "a" });
          } catch (error) {
            input.reportError(error);
          }
        }
      }
    },
    receipt: () => verifyDigestTraceFile(input),
    async seal() {
      const file = await verifyDigestTraceFile(input);
      if (file === undefined) return;
      const previous = await readTraceReceipt(input.directory);
      if (previous !== undefined && !isDeepStrictEqual(previous.writer, writer)) {
        throw new Error("Digest trace receipt belongs to a different execution");
      }
      const receipt = TraceReceiptSchema.parse({ ...file, writer, version: TRACE_RECEIPT_VERSION });
      await writeAtomically(join(input.directory, TRACE_RECEIPT_PATH), Buffer.from(JSON.stringify(receipt)));
    },
  };
}
