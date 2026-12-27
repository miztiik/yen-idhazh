/** How does one label reach state/labels.csv without a person giving the same judgement twice? */
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { parse } from "csv-parse/sync";
import { stringify } from "csv-stringify/sync";
import { sanitizeText } from "@idhazh/common-contracts/source-text/sanitize-text";
import { LABEL_COLUMNS, labelCells, LabelRowSchema } from "./declare-label-row";
import type { LabelRow, LabelTag } from "./declare-label-row";
import type { DrawnRow } from "./draw-label-queue";
import { readTextIfPresent } from "./read-reference-files";

export const LABELS_PATH = "state/labels.csv";
const NOTE_MAX = 300;

/** The row one person's verdict on one drawn item records. */
export function labelFor(row: DrawnRow, answer: {
  drawId: string; labeller: string; tag: LabelTag; note: string; seconds: number;
}): LabelRow {
  const note = [...sanitizeText(answer.note.trim())].slice(0, NOTE_MAX).join("");
  return LabelRowSchema.parse({
    label_id: row.label_id, draw_id: answer.drawId, url_key: row.url_key, source_url: row.source_url, date: row.date,
    run_id: row.run_id, output_digest: row.output_digest, summary_word_count: row.summary_words,
    source_seen_word_count: row.source_words, scorer_version: row.scorer_version, hhem_at_label: row.hhem,
    band_at_label: row.band, verdict: answer.tag === "none" ? "supported" : "unsupported", tag: answer.tag,
    labeller: answer.labeller, labelled_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    seconds_spent: Math.max(1, Math.round(answer.seconds)), note: note || null,
    extraction_suspect: row.extraction_suspect,
  });
}

const keyOf = (labelId: string, labeller: string) => `${labelId}\n${labeller}`;

/** Every (label_id, labeller) pair recorded: a second labeller on one row is the overlap that measures agreement. */
export async function readRecordedLabels(path: string): Promise<Set<string>> {
  const text = await readTextIfPresent(path);
  if (text === null) return new Set();
  const [header, ...records] = parse(text) as string[][];
  if (header !== undefined && header.join() !== LABEL_COLUMNS.join()) {
    throw new Error(`${LABELS_PATH} does not have the label columns. Migrate the file before appending to it.`);
  }
  const labelId = LABEL_COLUMNS.indexOf("label_id");
  const labeller = LABEL_COLUMNS.indexOf("labeller");
  return new Set(records.map(cells => keyOf(cells[labelId]!, cells[labeller]!)));
}

export const isRecorded = (recorded: ReadonlySet<string>, labelId: string, labeller: string) =>
  recorded.has(keyOf(labelId, labeller));

/** Appends one row and writes the header only into a new file; answers the number of rows written. */
export async function recordLabel(path: string, row: LabelRow): Promise<number> {
  const recorded = await readRecordedLabels(path);
  if (isRecorded(recorded, row.label_id, row.labeller)) return 0;
  const header = await readTextIfPresent(path) === null;
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, stringify([labelCells(row)], {
    header, columns: LABEL_COLUMNS, record_delimiter: "\n", quoted_match: /[\r\n]/,
  }));
  return 1;
}
