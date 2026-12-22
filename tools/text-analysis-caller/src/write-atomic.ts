/** How is one run-owned artifact written atomically without leaving partial bytes? */
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";

export function writeAtomic(path: string, content: Uint8Array): void {
  const parent = dirname(path);
  mkdirSync(parent, { recursive: true });
  const temporary = join(parent, `.tmp-${process.pid}-${randomUUID()}`);
  let fd: number | null = null;
  let moved = false;
  try {
    fd = openSync(temporary, "wx");
    let offset = 0;
    while (offset < content.byteLength) {
      const written = writeSync(fd, content, offset, content.byteLength - offset);
      if (written <= 0) {
        throw new Error("Incomplete atomic write.");
      }
      offset += written;
    }
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(temporary, path);
    moved = true;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // Ignore secondary close errors during rollback.
      }
    }
    if (!moved) {
      try {
        rmSync(temporary, { force: true });
      } catch {
        // Ignore best-effort temporary file cleanup failure.
      }
    }
  }
}
