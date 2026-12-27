/** How does older change history live in one gzip file per UTC month beside the graph? */
import type { Database } from "bun:sqlite";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { FiledGraphChangeSchema, GRAPH_CONTRACT_VERSION, type GraphChange } from "./declare-graph-contracts";
import { readChangeRow, type ChangeRow } from "./map-graph-rows";
import { GraphRefusal } from "./refuse-graph-request";

const DAY_MS = 24 * 60 * 60 * 1000;

export const nameChangeMonthFile = (month: string) => `changes-${month}.jsonl.gz`;

export type ChangeCursor = Pick<GraphChange, "decided_at" | "change_id">;

/** Oldest first; the id orders changes decided at the same instant. */
export function compareChanges(left: ChangeCursor, right: ChangeCursor): number {
  if (left.decided_at !== right.decided_at) return left.decided_at < right.decided_at ? -1 : 1;
  return left.change_id < right.change_id ? -1 : left.change_id > right.change_id ? 1 : 0;
}

export function listFiledMonths(db: Database): string[] {
  return db.query<{ month: string }, []>("SELECT month FROM change_month ORDER BY month").all().map(row => row.month);
}

export async function readChangeMonth(directory: string, month: string): Promise<GraphChange[]> {
  const file = Bun.file(join(directory, nameChangeMonthFile(month)));
  if (!(await file.exists())) throw new GraphRefusal("GRAPH_HISTORY_MISSING", `the ${month} change file is missing`);
  try {
    const text = new TextDecoder().decode(Bun.gunzipSync(await file.bytes()));
    return text.split("\n").filter(Boolean).map(line => {
      const { version: _version, ...change } = FiledGraphChangeSchema.parse(JSON.parse(line));
      return change;
    });
  } catch (error) {
    throw new GraphRefusal("GRAPH_UNUSABLE", `the ${month} change file breaks its contract`, { cause: error });
  }
}

async function writeChangeMonth(directory: string, month: string, changes: GraphChange[]): Promise<void> {
  const lines = changes.sort(compareChanges)
    .map(change => `${JSON.stringify(FiledGraphChangeSchema.parse({ version: GRAPH_CONTRACT_VERSION, ...change }))}\n`);
  const path = join(directory, nameChangeMonthFile(month));
  await writeFile(`${path}.tmp`, Bun.gzipSync(Buffer.from(lines.join(""))));
  await rename(`${path}.tmp`, path);
}

/**
 * Moves changes older than the hot window into their month files, and deletes month files that ended more than
 * change_months ago. Re-running it files the same changes once. `change_files` names every month file kept.
 */
export async function fileOlderChanges(
  db: Database, directory: string, retention: { change_retention_days: number; change_months: number }, now: Date,
): Promise<{ change_files: string[]; removed_files: string[] }> {
  const cutoff = new Date(now.getTime() - retention.change_retention_days * DAY_MS).toISOString();
  const oldestKept = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - retention.change_months, 1))
    .toISOString().slice(0, 7);
  const holds = (month: string) => Bun.file(join(directory, nameChangeMonthFile(month))).exists();
  const filed = new Set(listFiledMonths(db));
  for (const month of filed) {
    if (month >= oldestKept && !(await holds(month))) {
      throw new GraphRefusal("GRAPH_HISTORY_MISSING", `the ${month} change file is missing`);
    }
  }
  const older = db.query<ChangeRow, [string]>("SELECT * FROM change WHERE decided_at < ? ORDER BY decided_at, change_id")
    .all(cutoff).map(readChangeRow);
  const byMonth = Map.groupBy(
    older.filter(change => change.decided_at.slice(0, 7) >= oldestKept), change => change.decided_at.slice(0, 7));
  for (const [month, changes] of byMonth) {
    const held = filed.has(month) || await holds(month) ? await readChangeMonth(directory, month) : [];
    await writeChangeMonth(directory, month, [...new Map([...held, ...changes].map(each => [each.change_id, each])).values()]);
  }
  db.transaction(() => {
    const keep = db.query("INSERT OR IGNORE INTO change_month (month) VALUES (?)");
    for (const month of byMonth.keys()) keep.run(month);
    db.query("DELETE FROM change WHERE decided_at < ?").run(cutoff);
  })();
  const removed_files: string[] = [];
  for (const month of listFiledMonths(db).filter(each => each < oldestKept)) {
    await rm(join(directory, nameChangeMonthFile(month)), { force: true });
    db.query("DELETE FROM change_month WHERE month = ?").run(month);
    removed_files.push(nameChangeMonthFile(month));
  }
  return { change_files: listFiledMonths(db).map(nameChangeMonthFile), removed_files };
}
