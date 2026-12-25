/** How does a parent relay every diagnostic line of its child while it does other work? */
import { closeSync, mkdtempSync, openSync, readSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";

// How late a line may reach the parent while the child runs; the rest is read once it has exited.
const RELAY_INTERVAL_MS = 50;
const CHUNK_BYTES = 65_536;

/**
 * The child appends to a file and the parent reads it, not a stream: before 1.3.14, Bun could report a false end
 * of a child's stderr stream while the parent read another stream, which dropped every later line without a
 * word, and a file keeps every line however the runtime handles streams.
 */
export function tailChildDiagnostics(write: (line: string) => void) {
  const directory = mkdtempSync(join(tmpdir(), "idhazh-child-stderr-"));
  const descriptor = openSync(join(directory, "stderr.log"), "a+");
  const buffer = Buffer.alloc(CHUNK_BYTES);
  const decoder = new StringDecoder("utf8");
  let position = 0;
  let pending = "";
  let failure: { error: unknown } | undefined;
  function relay() {
    let count: number;
    while ((count = readSync(descriptor, buffer, 0, CHUNK_BYTES, position)) > 0) {
      position += count;
      pending += decoder.write(buffer.subarray(0, count));
      let newline: number;
      while ((newline = pending.indexOf("\n")) !== -1) {
        const line = pending.slice(0, newline);
        pending = pending.slice(newline + 1);
        write(line);
      }
    }
  }
  const timer = setInterval(() => {
    if (failure !== undefined) return;
    try { relay(); } catch (error) { failure = { error }; }
  }, RELAY_INTERVAL_MS);
  return {
    descriptor,
    /** Relay what is left once the child has exited, then delete the file. */
    finish() {
      clearInterval(timer);
      try {
        if (failure !== undefined) throw failure.error;
        relay();
        pending += decoder.end();
        if (pending !== "") write(pending);
      } finally {
        closeSync(descriptor);
        rmSync(directory, { recursive: true, force: true });
      }
    },
  };
}
