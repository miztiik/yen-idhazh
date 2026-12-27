/** Which validated rows do the reference collection files hold? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ReferenceDatasetKnobsSchema } from "../../../packages/common-contracts/src/schemas/config-files/summarizing-knobs.schema";
import {
  ReferenceDatasetRowSchema, ReferenceExtractionRowSchema, ReferenceManifestRowSchema,
} from "./declare-reference-rows";
import type {
  ReferenceDatasetRow, ReferenceExtractionRow, ReferenceManifestRow, ReferenceSplit,
} from "./declare-reference-rows";
import { splitLines, trimText } from "./split-article-text";

export const DATASET_FILE = "dataset.jsonl";
export const MANIFEST_FILE = "manifest.json";
export const ARTICLES_FILE = "articles.json";
export const METADATA_FILE = "metadata.json";

/** Line endings read as LF, which is what the digests were taken over. */
export async function readTextFile(path: string): Promise<string> {
  return (await readFile(path, "utf8")).replace(/\r\n?/g, "\n");
}

export async function readTextIfPresent(path: string): Promise<string | null> {
  try {
    return await readTextFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readTextFile(path));
}

export const articlePath = (datasetDir: string, urlKey: string) => join(datasetDir, "articles", `${urlKey}.txt`);

export async function readDataset(datasetDir: string): Promise<ReferenceDatasetRow[]> {
  const body = await readTextIfPresent(join(datasetDir, DATASET_FILE)) ?? "";
  return splitLines(body).filter(line => trimText(line) !== "")
    .map(line => ReferenceDatasetRowSchema.parse(JSON.parse(line)));
}

export async function readSplit(datasetDir: string, side: ReferenceSplit): Promise<string[]> {
  const body = await readTextIfPresent(join(datasetDir, "splits", `${side}.txt`)) ?? "";
  return splitLines(body).map(trimText).filter(line => line !== "");
}

export async function readManifest(datasetDir: string): Promise<ReferenceManifestRow[]> {
  return ReferenceManifestRowSchema.array().parse(await readJson(join(datasetDir, MANIFEST_FILE)));
}

export async function readExtractionRows(path: string): Promise<ReferenceExtractionRow[]> {
  return ReferenceExtractionRowSchema.array().parse(await readJson(path));
}

/** The floors and caps the frozen set is built to. */
export async function readReferenceKnobs(configDir: string) {
  const config = await readJson(join(configDir, "idhazh.json")) as { reference_dataset?: unknown };
  return ReferenceDatasetKnobsSchema.parse(config.reference_dataset);
}
export type ReferenceKnobs = Awaited<ReturnType<typeof readReferenceKnobs>>;
