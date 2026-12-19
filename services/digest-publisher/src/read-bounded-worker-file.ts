/** Open one named current worker file without following a symlink or exceeding its byte budget. */
import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

export async function readBoundedWorkerFile(path: string, maximumBytes: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const before = await lstat(path);
  if (!before.isFile() || before.isSymbolicLink()) throw new Error("Worker artifact member is not a plain file");
  if (before.size > maximumBytes) throw new Error("Worker artifacts exceed the byte limit");
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = await file.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size !== before.size) {
      throw new Error("Worker artifact member changed while opening");
    }
    const bytes = Buffer.alloc(opened.size + 1);
    let length = 0;
    while (length < bytes.length) {
      signal?.throwIfAborted();
      const part = await file.read(bytes, length, bytes.length - length, length);
      if (part.bytesRead === 0) break;
      length += part.bytesRead;
    }
    if (length !== opened.size || (await file.stat()).size !== opened.size) {
      throw new Error("Worker artifact member changed while reading");
    }
    return bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}
