/** How is a batch written so that one refused record leaves the others written? */
import { type Database, SQLiteError } from "bun:sqlite";
import { RecordRefusalCodeSchema, type RecordRefusalCode, type RefusedRecord } from "./declare-graph-contracts";

export class RecordRefusal extends Error {
  constructor(readonly code: RecordRefusalCode) {
    super(code);
    this.name = "RecordRefusal";
  }
}

/** The refusal a constraint or trigger of the schema stands for; null for anything else. */
function readRefusalCode(error: unknown): RecordRefusalCode | null {
  if (error instanceof RecordRefusal) return error.code;
  if (!(error instanceof SQLiteError)) return null;
  if (error.code === "SQLITE_CONSTRAINT_TRIGGER") return RecordRefusalCodeSchema.parse(error.message);
  if (error.code === "SQLITE_CONSTRAINT_UNIQUE" && error.message.includes("edge.source_id")) return "SECOND_PARENT";
  if (error.code === "SQLITE_CONSTRAINT_FOREIGNKEY") return "UNKNOWN_ENDPOINT";
  if (error.code === "SQLITE_CONSTRAINT_CHECK" && error.message.includes("self_edge")) return "SELF_EDGE";
  return null;
}

export type BatchRecord<Item> = Readonly<{ index: number; item: Item }>;

export const numberRecords = <Item>(items: readonly Item[]): BatchRecord<Item>[] =>
  items.map((item, index) => ({ index, item }));

/** One transaction for the batch and a savepoint for each record, so a refused record is undone alone. */
export function writeEachRecord<Item>(
  db: Database, records: readonly BatchRecord<Item>[], idOf: (item: Item) => string, write: (item: Item) => void,
): { written: BatchRecord<Item>[]; refused: RefusedRecord[] } {
  const written: BatchRecord<Item>[] = [];
  const refused: RefusedRecord[] = [];
  const writeAlone = db.transaction((item: Item) => write(item));
  db.transaction(() => {
    for (const record of records) {
      try {
        writeAlone(record.item);
        written.push(record);
      } catch (error) {
        const code = readRefusalCode(error);
        if (code === null) throw error;
        refused.push({ index: record.index, id: idOf(record.item), code });
      }
    }
  })();
  const inRequestOrder = (left: { index: number }, right: { index: number }) => left.index - right.index;
  return { written: written.sort(inRequestOrder), refused: refused.sort(inRequestOrder) };
}
