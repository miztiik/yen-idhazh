/** How is one table, or one week or month of it, saved to and read from its snapshot file? */
import { randomUUID } from "node:crypto";
import { rename, rm } from "node:fs/promises";
import { basename } from "node:path";
import type { Table } from "apache-arrow";
import { z } from "zod";
import { CountSchema } from "@idhazh/common-contracts";
import { EncoderRecipeSchema } from "@idhazh/persist-state/contracts";
import { arrow } from "./load-arrow-library";
import { VectorRefusal } from "./refuse-vector-request";

export const TABLE_FILE_VERSION = "2026-12-27" as const;
const DESCRIPTION_ENTRY = "table.json";
const ROWS_ENTRY = "rows.arrow";

export const TableFileSchema = z.strictObject({
  version: z.literal(TABLE_FILE_VERSION),
  // The table, or the week or month of it, that the file holds.
  table: z.string(),
  // What made the vectors; a store opened under another recipe does not load them.
  recipe: EncoderRecipeSchema,
  rows: CountSchema,
}).meta({
  version: TABLE_FILE_VERSION,
  readCompatibility: "current_only; a later change of this file ships a reader for this one in the same commit",
  changelog: [{ version: TABLE_FILE_VERSION, change: "Save a table as a tar of its rows and description." }],
});
export type TableFile = z.infer<typeof TableFileSchema>;

/** Rows are saved as one Arrow IPC file, so a snapshot holds no old versions or indexes of the working table. */
export async function writeTableFile(path: string, description: TableFile, rows: Table): Promise<number> {
  const bytes = await new Bun.Archive({
    [DESCRIPTION_ENTRY]: JSON.stringify(TableFileSchema.parse(description)),
    [ROWS_ENTRY]: arrow.tableToIPC(rows, "file"),
  }).bytes();
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await Bun.write(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
  return bytes.byteLength;
}

export async function readTableFile(path: string, table: string): Promise<{ description: TableFile; rows: Table }> {
  const unreadable = (detail: string, cause?: unknown) =>
    new VectorRefusal("VECTOR_SNAPSHOT_UNREADABLE", `${basename(path)}: ${detail}`, { cause });
  try {
    const entries = await new Bun.Archive(await Bun.file(path).bytes()).files();
    const description = entries.get(DESCRIPTION_ENTRY);
    const rows = entries.get(ROWS_ENTRY);
    if (description === undefined || rows === undefined) throw unreadable("an entry is missing");
    const parsed = TableFileSchema.parse(JSON.parse(await description.text()));
    if (parsed.table !== table) throw unreadable("the file holds another table");
    const loaded = arrow.tableFromIPC(new Uint8Array(await rows.arrayBuffer()));
    if (loaded.numRows !== parsed.rows) throw unreadable("the row count differs from the description");
    return { description: parsed, rows: loaded };
  } catch (error) {
    throw error instanceof VectorRefusal ? error : unreadable("not a table file", error);
  }
}
