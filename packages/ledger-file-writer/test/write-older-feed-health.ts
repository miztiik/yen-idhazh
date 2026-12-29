/** How does a test write a raw feed health file in the older row version without publisher or article-request fields? */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { FeedHealthStateRowSchema, PLANNER_ENVELOPE_VERSION, PlannerStoredFileEnvelopeSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { buildArrowTable } from "../src/parquet/arrow-builder";
import { LEDGER_PARQUET_WRITER } from "../src/parquet/envelope-footer";
import { digestRows } from "../src/parquet/row-digest";
import { readParquetEngineVersion, serializeParquet } from "../src/parquet/wasm-serializer";
import { describeObjectSchema } from "../src/row-schema";
import { createPlannerFileId } from "../src/uuid/file-id";
import type { LedgerSettings } from "../src/ledger-types";
import { plannerRecordings } from "./planner-recordings";

export const OLDER_FEED_HEALTH_VERSION = "2026-11-03";

const OlderFeedHealthStateRowSchema = z.strictObject(Object.fromEntries(
  Object.entries(FeedHealthStateRowSchema.shape).filter(
    ([name]) => name !== "publisher_id" && name !== "article_request_outcomes",
  ),
) as Omit<typeof FeedHealthStateRowSchema.shape, "publisher_id" | "article_request_outcomes">);

/** Returns the file's path from `root`. */
export async function writeOlderFeedHealth(
  root: string, day: string, feedId: string, prefix: readonly string[], compression: LedgerSettings["compression_raw"],
  rowVersion: string = OLDER_FEED_HEALTH_VERSION,
): Promise<string> {
  const seed = plannerRecordings(day).find(entry => entry.name === "feed-health-state")!.row;
  const row = OlderFeedHealthStateRowSchema.parse(Object.fromEntries(Object.entries({ ...seed, feed_id: feedId }).filter(
    ([name]) => name !== "publisher_id" && name !== "article_request_outcomes",
  )));
  const columns = describeObjectSchema(OlderFeedHealthStateRowSchema).fields;
  const writtenAtMs = Date.parse(`${day}T10:00:00Z`);
  const envelope = PlannerStoredFileEnvelopeSchema.parse({
    version: PLANNER_ENVELOPE_VERSION, row_schema_version: rowVersion,
    tier: "raw", ledger: "feed-health-state", covers: day, period: null,
    file_id: createPlannerFileId(writtenAtMs), content_sha256: digestRows([row], columns),
    writer: LEDGER_PARQUET_WRITER, writer_version: await readParquetEngineVersion(),
    compression, updated_at: new Date(writtenAtMs).toISOString(),
  });
  const metadata = new Map<string, string>([
    ["envelope_version", envelope.version], ["schema_version", envelope.row_schema_version],
    ["tier", envelope.tier], ["ledger", envelope.ledger], ["covers", envelope.covers],
    ["file_id", envelope.file_id], ["content_sha256", envelope.content_sha256],
    ["writer", envelope.writer], ["writer_version", envelope.writer_version],
    ["compression", envelope.compression], ["updated_at", envelope.updated_at!],
  ]);
  const rendered = await serializeParquet(buildArrowTable(columns, [row]), metadata, compression);
  const path = `state/raw/${prefix.join("/")}/${day.replaceAll("-", "/")}/${envelope.file_id}.parquet`;
  const target = join(root, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await Bun.write(target, rendered.data);
  return path;
}
