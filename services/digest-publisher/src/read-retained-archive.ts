/** How can one retained ZIP be read without trusting member paths or expanded sizes? */
import { buf as crc32 } from "crc-32";
import * as yauzl from "yauzl";

type ZipLimits = { maxExpandedBytes: number; maxMembers: number };

export async function readRetainedArchive(
  archive: Uint8Array, limits: ZipLimits, only?: ReadonlySet<string>,
): Promise<{ files: Map<string, Uint8Array>; expandedBytes: number; members: number }> {
  if (!Number.isSafeInteger(limits.maxExpandedBytes) || limits.maxExpandedBytes <= 0
    || !Number.isSafeInteger(limits.maxMembers) || limits.maxMembers <= 0) throw new Error("Invalid ZIP limits");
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
        const name = entry.fileName;
        const type = (entry.externalFileAttributes >>> 16) & 0o170000;
        expanded += entry.uncompressedSize;
        if (!name || name === "." || name === ".." || /[/\\:\0]/.test(name)
          || names.has(name) || (type !== 0 && type !== 0o100000)
          || (entry.externalFileAttributes & 0x10) !== 0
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
      if (only && !only.has(entry.fileName)) continue;
      const stream = await new Promise<NodeJS.ReadableStream>((resolve, reject) => {
        zip.openReadStream(entry, (error, value) =>
          error || !value ? reject(new Error("Corrupt retained ZIP")) : resolve(value));
      });
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of stream as AsyncIterable<Buffer>) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        read += bytes.length;
        if (size > entry.uncompressedSize || read > limits.maxExpandedBytes) {
          throw new Error("Oversized retained ZIP");
        }
        chunks.push(bytes);
      }
      const data = Buffer.concat(chunks, size);
      if (size !== entry.uncompressedSize || (crc32(data) >>> 0) !== entry.crc32) {
        throw new Error("Corrupt retained ZIP member");
      }
      result.set(entry.fileName, data);
    }
    return { files: result, expandedBytes: expanded, members: entries.length };
  } catch {
    throw new Error("Invalid, unsafe or oversized retained ZIP");
  } finally {
    zip.close();
  }
}
