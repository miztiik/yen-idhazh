/** How are bounded JSONL byte records framed and published without losing a valid prefix? */
import { randomUUID } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogBytes } from "@idhazh/common-contracts/write-log-line";

export interface ByteConsoleSink {
  write(record: Uint8Array): number;
  flush?(): void;
}

export const stderrConsoleSink: ByteConsoleSink = {
  write(record: Uint8Array): number {
    const written = writeLogBytes(record);
    // Each record is one validated event line; the console keeps the child's own bytes.
    const line = new TextDecoder().decode(record).trimEnd();
    recordEventLine(JSON.parse(line), line);
    return written;
  },
};

export class EventRecords {
  readonly limit: number;
  readonly receive: (record: Uint8Array) => void;
  readonly errors: Set<string>;
  readonly pending: number[] = [];
  discarding = false;

  constructor(limit: number, receive: (record: Uint8Array) => void, errors: Set<string>) {
    this.limit = limit;
    this.receive = receive;
    this.errors = errors;
  }

  feed(chunk: Uint8Array): void {
    if (chunk.byteLength === 0) return;
    let start = 0;
    let segmentIndex = 0;
    for (let index = 0; index <= chunk.byteLength; index += 1) {
      if (index < chunk.byteLength && chunk[index] !== 0x0a) continue;
      const part = chunk.subarray(start, index);
      if (segmentIndex > 0) {
        if (!this.discarding) {
          const line = new Uint8Array(this.pending.length + 1);
          line.set(this.pending, 0);
          line[this.pending.length] = 0x0a;
          this.receive(line);
        }
        this.pending.length = 0;
        this.discarding = false;
      }
      if (this.pending.length + part.byteLength >= this.limit) {
        this.errors.add("An API stderr record exceeded the native event byte limit.");
        this.pending.length = 0;
        this.discarding = true;
      } else if (!this.discarding) {
        for (let offset = 0; offset < part.byteLength; offset += 1) {
          this.pending.push(part[offset]!);
        }
      }
      start = index + 1;
      segmentIndex += 1;
    }
  }

  finish(): void {
    if (this.pending.length > 0 || this.discarding) {
      this.errors.add("The API stderr stream ended with an incomplete event record.");
    }
    this.pending.length = 0;
    this.discarding = false;
  }
}

export class EventFile {
  readonly path: string;
  readonly provider: string;
  readonly errors: Set<string>;
  fd: number | null = null;
  temporary: string | null = null;
  length = 0;
  failed = false;

  constructor(path: string, provider: string, errors: Set<string>) {
    this.path = path;
    this.provider = provider;
    this.errors = errors;
    try {
      const parent = dirname(path);
      mkdirSync(parent, { recursive: true });
      const tempPath = join(parent, `.events-${process.pid}-${randomUUID()}.tmp`);
      this.fd = openSync(tempPath, "wx+");
      this.temporary = tempPath;
    } catch {
      this.failed = true;
      this.errors.add(`The ${provider} event file could not be opened.`);
    }
  }

  write(record: Uint8Array): void {
    if (this.failed || this.fd === null) return;
    try {
      let offset = 0;
      while (offset < record.byteLength) {
        const written = writeSync(this.fd, record, offset, record.byteLength - offset);
        if (written <= 0) {
          throw new Error("Incomplete event write.");
        }
        offset += written;
      }
      this.length += record.byteLength;
    } catch {
      this.failed = true;
      this.errors.add(`The ${this.provider} event file could not be written.`);
    }
  }

  finish(): void {
    if (this.fd !== null) {
      try {
        closeSync(this.fd);
      } catch {
        this.errors.add(`The ${this.provider} event file could not be closed.`);
      }
      this.fd = null;
    }
    if (this.temporary === null) return;
    let moved = false;
    let finalizeFd: number | null = null;
    try {
      finalizeFd = openSync(this.temporary, "r+");
      ftruncateSync(finalizeFd, this.length);
      fsyncSync(finalizeFd);
      closeSync(finalizeFd);
      finalizeFd = null;
      renameSync(this.temporary, this.path);
      moved = true;
    } catch {
      this.errors.add(`The ${this.provider} event file could not be finalized.`);
    } finally {
      if (finalizeFd !== null) {
        try {
          closeSync(finalizeFd);
        } catch {
          // Ignore secondary close failure.
        }
      }
      if (!moved) {
        try {
          rmSync(this.temporary, { force: true });
        } catch {
          // Preserve error set; cleanup is best-effort.
        }
      }
    }
  }
}

export function mirrorRecord(
  record: Uint8Array,
  destination: EventFile,
  consoleSink: ByteConsoleSink,
  errors: Set<string>,
): void {
  destination.write(record);
  try {
    if (consoleSink.write(record) !== record.byteLength) {
      throw new Error("Incomplete console write.");
    }
    consoleSink.flush?.();
  } catch {
    errors.add("An API event could not be delivered to the workflow console.");
  }
}
