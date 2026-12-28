/** Do stream framing, atomic event files, and CloudEvent routing preserve complete records? */
import { describe, expect, test } from "bun:test";
import { closeSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RUN_LOG_ENV } from "@idhazh/common-contracts/write-event-line";
import { ProviderEventCapture } from "../src/capture-events";
import { type ByteConsoleSink, EventFile, EventRecords, mirrorRecord, stderrConsoleSink } from "../src/capture-stream";
import { SPACY_EVENT_SOURCE, SpacyCloudEventSchema } from "../src/contracts/spacy-wire.schema";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

class MemoryConsoleSink implements ByteConsoleSink {
  private readonly chunks: Uint8Array[] = [];
  closed = false;

  write(record: Uint8Array): number {
    if (this.closed) {
      throw new Error("Console stream closed.");
    }
    const copy = new Uint8Array(record.byteLength);
    copy.set(record);
    this.chunks.push(copy);
    return record.byteLength;
  }

  bytes(): Uint8Array {
    const total = this.chunks.reduce((sum, item) => sum + item.byteLength, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return merged;
  }

  text(): string {
    return decoder.decode(this.bytes());
  }
}

function withTempDir(run: (directory: string) => void | Promise<void>): Promise<void> | void {
  const directory = mkdtempSync(join(tmpdir(), "idhazh-stream-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    const result = run(directory);
    if (result instanceof Promise) {
      return result.finally(cleanup);
    }
    cleanup();
  } catch (error) {
    cleanup();
    throw error;
  }
}

describe("EventRecords and EventFile", () => {
  test("fragmented records preserve exact bytes and deliver before EOF", () => {
    const records: string[] = [];
    const errors = new Set<string>();
    const first = '{"source":"/services/text-analysis","time":"2026-11-09T19:00:00Z"}\n';
    const second = '{"source":"/services/text-analysis","data":{"status":"stopped"}}\n';
    const combined = encoder.encode(first + second);
    const reader = new EventRecords(
      Math.max(encoder.encode(first).byteLength, encoder.encode(second).byteLength),
      record => records.push(decoder.decode(record)),
      errors,
    );
    for (let offset = 0; offset < combined.byteLength; offset += 7) {
      reader.feed(combined.subarray(offset, offset + 7));
    }
    expect(records).toEqual([first, second]);
    reader.finish();
    expect(errors.size).toBe(0);
  });

  test("oversized record is bounded and later complete records survive", () => {
    const records: string[] = [];
    const errors = new Set<string>();
    const reader = new EventRecords(8, record => records.push(decoder.decode(record)), errors);
    for (let index = 0; index < 10; index += 1) {
      reader.feed(encoder.encode("private"));
      expect(reader.pending.length).toBeLessThan(reader.limit);
    }
    reader.feed(encoder.encode("\n{}\n"));
    reader.finish();
    expect(records).toEqual(["{}\n"]);
    expect(errors.size).toBeGreaterThan(0);
    expect([...errors].join(" ")).not.toContain("private");
  });

  test("unterminated record is not reported as complete", () => {
    const records: string[] = [];
    const errors = new Set<string>();
    const reader = new EventRecords(16, record => records.push(decoder.decode(record)), errors);
    reader.feed(encoder.encode("{}\nprivate"));
    reader.finish();
    expect(records).toEqual(["{}\n"]);
    expect(errors.size).toBeGreaterThan(0);
    expect([...errors].join(" ")).not.toContain("private");
  });

  test("console and atomically finished file keep identical complete records", () =>
    withTempDir(directory => {
      const errors = new Set<string>();
      const consoleSink = new MemoryConsoleSink();
      const lines = ['{"status":"starting"}\n', '{"status":"stopped"}\n'];
      const target = join(directory, "spacy", "events.jsonl");
      const destination = new EventFile(target, "spaCy", errors);
      let expected = "";
      for (const line of lines) {
        mirrorRecord(encoder.encode(line), destination, consoleSink, errors);
        expected += line;
        expect(consoleSink.text()).toBe(expected);
      }
      expect(existsSync(target)).toBe(false);
      destination.finish();
      expect(readFileSync(target, "utf8")).toBe(lines.join(""));
      expect(errors.size).toBe(0);
    }));

  test("console failure does not discard the provider file", () =>
    withTempDir(directory => {
      const errors = new Set<string>();
      const consoleSink = new MemoryConsoleSink();
      consoleSink.closed = true;
      const line = '{"status":"failed"}\n';
      const target = join(directory, "spacy", "events.jsonl");
      const destination = new EventFile(target, "spaCy", errors);
      mirrorRecord(encoder.encode(line), destination, consoleSink, errors);
      destination.finish();
      expect(readFileSync(target, "utf8")).toBe(line);
      expect([...errors].join(" ")).toContain("console");
    }));

  test("file failure preserves its valid prefix and continues console delivery", () =>
    withTempDir(directory => {
      const errors = new Set<string>();
      const consoleSink = new MemoryConsoleSink();
      const first = '{"status":"ready"}\n';
      const second = '{"status":"stopped"}\n';
      const target = join(directory, "spacy", "events.jsonl");
      const destination = new EventFile(target, "spaCy", errors);
      mirrorRecord(encoder.encode(first), destination, consoleSink, errors);
      expect(destination.fd).not.toBeNull();
      if (destination.fd !== null) {
        const trailing = encoder.encode('{"uncommitted":');
        writeSync(destination.fd, trailing, 0, trailing.byteLength);
        closeSync(destination.fd);
      }
      mirrorRecord(encoder.encode(second), destination, consoleSink, errors);
      destination.finish();
      expect(readFileSync(target, "utf8")).toBe(first);
      expect(consoleSink.text()).toBe(first + second);
      expect([...errors].join(" ")).toContain("spaCy event file");
    }));

  test("file open failure still allows console delivery", () =>
    withTempDir(directory => {
      const errors = new Set<string>();
      const consoleSink = new MemoryConsoleSink();
      const line = '{"status":"failed"}\n';
      const blocked = join(directory, "blocked");
      writeFileSync(blocked, "not a directory");
      const destination = new EventFile(join(blocked, "events.jsonl"), "spaCy", errors);
      mirrorRecord(encoder.encode(line), destination, consoleSink, errors);
      destination.finish();
      expect(consoleSink.text()).toBe(line);
      expect([...errors].join(" ")).toContain("could not be opened");
    }));

  test("the stderr relay passes the child's bytes and records the event in the run log", () =>
    withTempDir(directory => {
      const runLog = join(directory, "run-log.jsonl");
      const record = encoder.encode('{"status":"ready"}\n');
      process.env[RUN_LOG_ENV] = runLog;
      try {
        expect(stderrConsoleSink.write(record)).toBe(record.byteLength);
      } finally {
        delete process.env[RUN_LOG_ENV];
      }
      expect(readFileSync(runLog, "utf8")).toBe(decoder.decode(record));
    }));

  test("ProviderEventCapture validates CloudEvents and rejects cross-source or malformed lines", () =>
    withTempDir(async directory => {
      const consoleSink = new MemoryConsoleSink();
      const validSpacyLine = `${JSON.stringify({
        specversion: "1.0",
        id: "11111111-2222-4333-8444-555555555555",
        source: SPACY_EVENT_SOURCE,
        type: "text-analysis.service.ready",
        time: "2026-12-17T10:00:00.000Z",
        datacontenttype: "application/json",
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
        data: {
          level: "INFO",
          enabled: true,
          status: "ready",
          active_requests: 0,
          max_concurrent_requests: 2,
          pool_ready: true,
        },
      })}\n`;
      const crossSourceLine = `${JSON.stringify({
        specversion: "1.0",
        id: "11111111-2222-4333-8444-555555555556",
        source: "/services/other",
        type: "text-analysis.service.ready",
        time: "2026-12-17T10:00:01.000Z",
        datacontenttype: "application/json",
        traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
        data: {
          level: "INFO",
          enabled: true,
          status: "ready",
          active_requests: 0,
          max_concurrent_requests: 2,
          pool_ready: true,
        },
      })}\n`;
      expect(SpacyCloudEventSchema.safeParse(JSON.parse(crossSourceLine)).success).toBe(false);

      const target = join(directory, "spacy", "events.jsonl");
      const capture = new ProviderEventCapture(
        {
          providerLabel: "spaCy",
          expectedSource: SPACY_EVENT_SOURCE,
          maxEventBytes: 4096,
          eventFilePath: target,
          schema: SpacyCloudEventSchema,
        },
        consoleSink,
      );
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(validSpacyLine));
          controller.enqueue(encoder.encode(crossSourceLine));
          controller.close();
        },
      });
      capture.start(stream);
      const error = await capture.finish(1_000);
      expect(error).toContain("malformed or not a recognized native event");
      expect(readFileSync(target, "utf8")).toBe(validSpacyLine);
      expect(consoleSink.text()).toBe(validSpacyLine);
    }));
});
