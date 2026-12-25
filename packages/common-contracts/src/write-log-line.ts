/** How does a line reach this process's log, the error stream? */
import { writeSync } from "node:fs";

export function writeLogLine(line: string): void {
  console.error(line);
}

/** Text a child or a tool already wrote, passed on as it is. */
export function writeLogText(text: string | Uint8Array): void {
  process.stderr.write(text);
}

/** Bytes a child already framed, written at once; returns how many reached the stream. */
export function writeLogBytes(bytes: Uint8Array): number {
  return writeSync(2, bytes, 0, bytes.byteLength);
}
