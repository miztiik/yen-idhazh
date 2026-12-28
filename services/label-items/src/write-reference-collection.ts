/** What is written beside one reference collection so that its counts can be checked? */
import { readFile } from "node:fs/promises";
import type { z } from "zod";
import { ReferenceMetadataSchema } from "./declare-reference-rows";
import type { ReferenceLocalConfig, ReferenceMetadata } from "./declare-reference-rows";
import { readJson } from "./read-reference-files";
import { compareCodePoints } from "./split-article-text";
import { canonicalJson, pathUnder, sha256Hex, writeAtomically } from "./write-reference-files";

const COLLECTION_SCHEMAS = {
  import: "reference-dataset-manifest",
  extraction: "reference-dataset-extractions",
  cleaning: "reference-dataset-extractions",
  selection: "reference-dataset-selection",
} as const;

type CountedRow = { source_domain: string; host: string; publisher: string; vertical: string | null };
type Totals = Pick<ReferenceMetadata, "import_totals" | "extraction_totals" | "cleaning_totals" | "selection_totals">;

export function tally(values: Iterable<string>): Record<string, number> {
  const counted = new Map<string, number>();
  for (const value of values) counted.set(value, (counted.get(value) ?? 0) + 1);
  return Object.fromEntries([...counted].sort((a, b) => compareCodePoints(a[0], b[0])));
}

export function utcNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Writes the rows, reads them back, and counts what the file holds rather than what the caller meant. */
export async function writeReferenceCollection<Row extends CountedRow>(input: {
  root: string; phase: keyof typeof COLLECTION_SCHEMAS; inputPath: string; outputPath: string; metadataPath: string;
  rows: readonly Row[]; rowSchema: z.ZodType<Row>; settings: ReferenceLocalConfig;
  lengthened?: ReferenceMetadata["lengthened_publishers"]; totals: (written: Row[]) => Partial<Totals>;
}): Promise<{ written: Row[]; meta: ReferenceMetadata }> {
  await writeAtomically(input.outputPath, canonicalJson(input.rows));
  const written = input.rowSchema.array().parse(await readJson(input.outputPath));
  const publishers = tally(written.map(row => row.publisher));
  const meta = ReferenceMetadataSchema.parse({
    phase: input.phase,
    generated_at: utcNow(),
    collection_schema: COLLECTION_SCHEMAS[input.phase],
    input_path: pathUnder(input.root, input.inputPath),
    input_sha256: sha256Hex(await readFile(input.inputPath)),
    output_path: pathUnder(input.root, input.outputPath),
    output_sha256: sha256Hex(await readFile(input.outputPath)),
    rows: written.length,
    verticals: tally(written.flatMap(row => row.vertical ? [row.vertical] : [])),
    domains: tally(written.map(row => row.source_domain)),
    hosts: tally(written.map(row => row.host)),
    publishers,
    publisher_hosts: Object.fromEntries(Object.keys(publishers).map(publisher => [
      publisher,
      [...new Set(written.filter(row => row.publisher === publisher).map(row => row.host))].sort(compareCodePoints),
    ])),
    lengthened_publishers: input.lengthened ?? {},
    settings: input.settings,
    ...input.totals(written),
  });
  await writeAtomically(input.metadataPath, canonicalJson(meta));
  return { written, meta };
}
