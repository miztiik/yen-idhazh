/** Where does one run keep the judge cases and setting trials it filed, between its scoring stage and its record job? */
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { TopicTreeCasesRowContract, TreeSettingTrialsRowContract } from "@idhazh/common-contracts";
import { z } from "zod";

/** Kept beside the telemetry receipts, so the telemetry artifact carries it to the record job. */
export const TREE_ROWS_FILE = "topic-tree.json";

const TreeRowsSchema = z.strictObject({
  cases: z.array(TopicTreeCasesRowContract.schema),
  trials: z.array(TreeSettingTrialsRowContract.schema),
});
export type TreeRows = z.infer<typeof TreeRowsSchema>;

/** Takes the rows as written, so a case that names no topic may leave the column out. */
export async function writeTreeRows(directory: string, rows: z.input<typeof TreeRowsSchema>): Promise<void> {
  const file = join(directory, TREE_ROWS_FILE);
  await mkdir(directory, { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(TreeRowsSchema.parse(rows)));
  await rename(`${file}.tmp`, file);
}

export async function readTreeRows(directory: string): Promise<TreeRows | null> {
  try {
    return TreeRowsSchema.parse(JSON.parse(await readFile(join(directory, TREE_ROWS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
