/** Where does one run keep its topic-quality row between its stages and its record job? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TopicQualityRowContract, type TopicQualityRow } from "@idhazh/common-contracts";

/** Kept beside the telemetry receipts, so the telemetry artifact carries it to the record job. */
export const QUALITY_ROW_FILE = "topic-quality.json";

export async function writeQualityRow(directory: string, row: TopicQualityRow): Promise<void> {
  const file = join(directory, QUALITY_ROW_FILE);
  await mkdir(directory, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(row));
  await rename(`${file}.tmp`, file);
}

export async function readQualityRow(directory: string): Promise<TopicQualityRow | null> {
  try {
    return TopicQualityRowContract.schema.parse(JSON.parse(await readFile(join(directory, QUALITY_ROW_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
