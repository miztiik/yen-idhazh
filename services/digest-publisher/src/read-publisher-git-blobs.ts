/** Verify bounded batches of named plain Git blobs against their object IDs. */
import { createHash } from "node:crypto";
import type { BaseEntry, PublisherBaseLimits } from "./publisher-base-git";

const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
const HEADER = /^([a-f0-9]+) blob (0|[1-9][0-9]*)$/;
// Full SHA-256, type literal, largest safe byte count, and both line feeds.
const HEADER_BYTES = 64 + " blob ".length + String(Number.MAX_SAFE_INTEGER).length + 2;

export async function readPublisherGitBlobs(
  entries: readonly BaseEntry[],
  limits: PublisherBaseLimits,
  run: (args: string[], input: Buffer, maxBytes: number) => Promise<Buffer>,
  expectedBytes?: ReadonlyMap<string, number>,
): Promise<Map<string, Buffer>> {
  if (entries.length > limits.maxFiles) throw new Error("Named publisher paths exceed limits");
  if (entries.some(entry => entry.mode !== "100644" || entry.type !== "blob" || !OBJECT_ID.test(entry.oid))) {
    throw new Error("Named publisher inputs must be plain Git blobs");
  }
  const ids = [...new Set(entries.map(entry => entry.oid))];
  if (ids.length === 0) return new Map();
  const requested = Buffer.from(`${ids.join("\n")}\n`);
  const allowance = ids.length * HEADER_BYTES;
  const metadata = (await run(
    ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], requested, allowance,
  )).toString("utf8");
  const rows = metadata.split("\n");
  if (rows.pop() !== "" || rows.length !== ids.length) throw new Error("Invalid Git blob batch metadata");
  const sizes = new Map<string, number>();
  for (const [index, oid] of ids.entries()) {
    const header = HEADER.exec(rows[index]!);
    if (header?.[1] !== oid) throw new Error("Git did not identify a requested blob");
    const size = Number(header[2]);
    if (!Number.isSafeInteger(size) || size > limits.maxFileBytes) throw new Error("Base file exceeds limit");
    if (expectedBytes !== undefined && size !== expectedBytes.get(oid)) {
      throw new Error("Base file differs from its declared size");
    }
    sizes.set(oid, size);
  }
  let total = 0;
  for (const { oid } of entries) {
    total += sizes.get(oid)!;
    if (total > limits.maxTotalBytes) throw new Error("Base files exceed total limit");
  }
  const byteBudget = [...sizes.values()].reduce((sum, size) => sum + size, allowance);
  if (!Number.isSafeInteger(byteBudget)) throw new Error("Git blob batch exceeds its byte limit");
  const output = await run(["cat-file", "--batch"], requested, byteBudget);
  const blobs = new Map<string, Buffer>();
  let offset = 0;
  for (const oid of ids) {
    const endHeader = output.indexOf(0x0a, offset);
    if (endHeader < 0 || output.subarray(offset, endHeader).toString("utf8") !== rows[blobs.size]) {
      throw new Error("Git blob identity or size changed");
    }
    const size = sizes.get(oid)!;
    const end = endHeader + 1 + size;
    if (output[end] !== 0x0a) throw new Error("Git blob batch is truncated");
    const bytes = output.subarray(endHeader + 1, end);
    const actual = createHash(oid.length === 40 ? "sha1" : "sha256")
      .update(`blob ${size}\0`).update(bytes).digest("hex");
    if (actual !== oid) throw new Error("Git blob identity mismatch");
    blobs.set(oid, bytes);
    offset = end + 1;
  }
  if (offset !== output.length) throw new Error("Git blob batch includes unexpected bytes");
  return blobs;
}
