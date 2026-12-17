/** How does each supervised API stderr stream validate and route its own CloudEvents until EOF? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import {
  type ByteConsoleSink,
  EventFile,
  EventRecords,
  mirrorRecord,
  stderrConsoleSink,
} from "./capture-stream";
import {
  GLINER_EVENT_SOURCE,
  GlinerCloudEventSchema,
  GlinerServiceSettingsSchema,
} from "./contracts/gliner-wire.schema";
import {
  SPACY_EVENT_SOURCE,
  SpacyCloudEventSchema,
  SpacyServiceSettingsSchema,
} from "./contracts/spacy-wire.schema";

const utf8Decoder = new TextDecoder("utf-8", { fatal: true });

export interface ProviderEventRouteConfig {
  readonly providerLabel: "spaCy" | "GLiNER";
  readonly expectedSource: string;
  readonly maxEventBytes: number;
  readonly eventFilePath: string;
  readonly schema: z.ZodType;
}

export class ProviderEventCapture {
  private readonly errors = new Set<string>();
  private readonly destination: EventFile;
  private readonly records: EventRecords;
  private readonly expectedSource: string;
  private readonly limit: number;
  private readonly schema: z.ZodType;
  private readonly consoleSink: ByteConsoleSink;
  private drainPromise: Promise<void> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

  constructor(config: ProviderEventRouteConfig, consoleSink: ByteConsoleSink = stderrConsoleSink) {
    this.expectedSource = config.expectedSource;
    this.limit = config.maxEventBytes;
    this.schema = config.schema;
    this.consoleSink = consoleSink;
    this.destination = new EventFile(config.eventFilePath, config.providerLabel, this.errors);
    this.records = new EventRecords(this.limit, record => this.receive(record), this.errors);
  }

  private receive(record: Uint8Array): void {
    try {
      if (record.byteLength > this.limit) {
        this.errors.add("An API stderr record exceeded its provider event byte limit.");
        return;
      }
      const decoded = utf8Decoder.decode(record);
      const payload: unknown = JSON.parse(decoded);
      if (
        typeof payload !== "object"
        || payload === null
        || Array.isArray(payload)
        || !("source" in payload)
        || payload.source !== this.expectedSource
      ) {
        throw new Error("Unrecognized native event source.");
      }
      this.schema.parse(payload);
    } catch {
      this.errors.add("An API stderr record was malformed or not a recognized native event.");
      return;
    }
    mirrorRecord(record, this.destination, this.consoleSink, this.errors);
  }

  start(stream: ReadableStream<Uint8Array> | null): void {
    if (stream === null) {
      throw new Error("The API stderr pipe is unavailable.");
    }
    const reader = stream.getReader();
    this.reader = reader;
    this.drainPromise = (async () => {
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value !== undefined && value.byteLength > 0) {
            this.records.feed(value);
          }
        }
      } catch {
        this.errors.add("The API stderr stream could not be drained.");
      } finally {
        reader.releaseLock();
        this.reader = null;
      }
    })();
  }

  async finish(timeoutMs: number): Promise<string | null> {
    if (this.drainPromise !== null) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          this.drainPromise,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("EOF timeout")), timeoutMs);
          }),
        ]);
      } catch {
        this.errors.add("The API stderr stream did not reach EOF after process cleanup.");
        if (this.reader !== null) {
          try {
            await this.reader.cancel();
          } catch {
            this.errors.add("The API stderr stream could not be closed.");
          }
        }
      } finally {
        clearTimeout(timer);
      }
    }
    this.records.finish();
    this.destination.finish();
    const ordered = [...this.errors].sort();
    return ordered.length > 0 ? ordered.join(" ") : null;
  }
}

export function createSpacyEventCapture(
  outputDirectory: string,
  consoleSink: ByteConsoleSink = stderrConsoleSink,
): ProviderEventCapture {
  const raw: unknown = JSON.parse(
    readFileSync(join(outputDirectory, "spacy", "settings.json"), "utf8"),
  );
  const settings = SpacyServiceSettingsSchema.parse(raw);
  return new ProviderEventCapture(
    {
      providerLabel: "spaCy",
      expectedSource: SPACY_EVENT_SOURCE,
      maxEventBytes: settings.logging.max_event_bytes,
      eventFilePath: join(outputDirectory, "spacy", "events.jsonl"),
      schema: SpacyCloudEventSchema,
    },
    consoleSink,
  );
}

export function createGlinerEventCapture(
  outputDirectory: string,
  consoleSink: ByteConsoleSink = stderrConsoleSink,
): ProviderEventCapture {
  const raw: unknown = JSON.parse(
    readFileSync(join(outputDirectory, "gliner", "settings.json"), "utf8"),
  );
  const settings = GlinerServiceSettingsSchema.parse(raw);
  return new ProviderEventCapture(
    {
      providerLabel: "GLiNER",
      expectedSource: GLINER_EVENT_SOURCE,
      maxEventBytes: settings.logging.max_event_bytes,
      eventFilePath: join(outputDirectory, "gliner", "events.jsonl"),
      schema: GlinerCloudEventSchema,
    },
    consoleSink,
  );
}
