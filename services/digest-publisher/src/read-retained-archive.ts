/** How can one retained ZIP be read without trusting member paths or expanded sizes? */
import { addAbortSignal, type Readable } from "node:stream";
import { buf as crc32 } from "crc-32";
import * as yauzl from "yauzl";

type ZipLimits = { maxExpandedBytes: number; maxFileBytes: number; maxMembers: number };

/** A member name is one plain file name, never a path. */
export function isPlainArchiveMemberName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[/\\:\0]/.test(name);
}

export async function readRetainedArchive(
  archive: Uint8Array, limits: ZipLimits, only?: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<{ files: Map<string, Uint8Array>; expandedBytes: number; members: number }> {
  if (!Number.isSafeInteger(limits.maxExpandedBytes) || limits.maxExpandedBytes <= 0
    || !Number.isSafeInteger(limits.maxFileBytes) || limits.maxFileBytes <= 0
    || !Number.isSafeInteger(limits.maxMembers) || limits.maxMembers <= 0) throw new Error("Invalid ZIP limits");
  signal?.throwIfAborted();
  const zip = await new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(Buffer.from(archive), { lazyEntries: true, autoClose: false, validateEntrySizes: true },
      (error, file) => error || !file ? reject(new Error("Invalid retained ZIP")) : resolve(file));
  });
  try {
    let expanded = 0;
    const entries = await new Promise<yauzl.Entry[]>((resolve, reject) => {
      const found: yauzl.Entry[] = [];
      const names = new Set<string>();
      zip.on("error", reject);
      zip.on("end", () => resolve(found));
      zip.on("entry", entry => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const name = entry.fileName;
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        expanded += entry.uncompressedSize;
        if (!isPlainArchiveMemberName(name)
          || names.has(name) || (type !== 0 && type !== 0o100000)
          || (entry.externalFileAttributes & 0x10) !== 0
          || entry.uncompressedSize > limits.maxFileBytes
          || !Number.isSafeInteger(expanded) || expanded > limits.maxExpandedBytes
          || found.length >= limits.maxMembers) {
          reject(new Error("Unsafe or oversized retained ZIP"));
          return;
        }
        names.add(name);
        found.push(entry);
        zip.readEntry();
      });
      zip.readEntry();
    });
    const result = new Map<string, Uint8Array>();
    let read = 0;
    for (const entry of entries) {
      signal?.throwIfAborted();
      const retain = only === undefined || only.has(entry.fileName);
      const stream = await new Promise<Readable>((resolve, reject) => {
        zip.openReadStream(entry, (error, value) =>
          error || !value ? reject(new Error("Corrupt retained ZIP")) : resolve(value));
      });
      if (signal) addAbortSignal(signal, stream);
      const chunks: Buffer[] = [];
      let size = 0;
      let checksum = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        signal?.throwIfAborted();
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        read += bytes.length;
        checksum = crc32(bytes, checksum);
        if (size > entry.uncompressedSize || read > limits.maxExpandedBytes) {
          throw new Error("Oversized retained ZIP");
        }
        if (retain) chunks.push(bytes);
      }
      if (size !== entry.uncompressedSize || (checksum >>> 0) !== entry.crc32) {
        throw new Error("Corrupt retained ZIP member");
      }
      if (retain) result.set(entry.fileName, Buffer.concat(chunks, size));
    }
    return { files: result, expandedBytes: expanded, members: entries.length };
  } catch {
    signal?.throwIfAborted();
    throw new Error("Invalid, unsafe or oversized retained ZIP");
  } finally {
    zip.close();
  }
}
