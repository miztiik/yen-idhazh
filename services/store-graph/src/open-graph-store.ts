/** Which working copy does an open store write, and which directory did it come from? */
import { Database, SQLiteError } from "bun:sqlite";
import { randomBytes } from "node:crypto";
import { copyFile, mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { createGraphSchema, GRAPH_SCHEMA_VERSION, readGraphSchemaVersion, writeParentRules } from "./create-graph-schema";
import type { GraphConfig } from "./load-graph-config";
import { GraphRefusal } from "./refuse-graph-request";

export const GRAPH_WORK_DIRECTORY = "backend/var/store-graph";
export const GRAPH_FILE = "graph.sqlite";

// Closing finalizes cached statements only, and one left over keeps the file open. The cache holds every
// statement this service prepares.
Database.MAX_QUERY_CACHE_SIZE = 256;

export type GraphStore = Readonly<{
  db: Database;
  /** The caller's directory, which a checkpoint writes into. */
  directory: string;
  workDirectory: string;
  config: GraphConfig;
  startedEmpty: boolean;
}>;

/** Copies the directory's graph into a working file, or starts an empty one; the directory is untouched. */
export async function openGraphStore(input: {
  root: string; directory: string; workDirectory: string; config: GraphConfig;
}): Promise<GraphStore> {
  const directory = join(input.root, input.directory);
  if (!(await stat(directory).catch(() => null))?.isDirectory()) {
    throw new GraphRefusal("GRAPH_DIRECTORY_MISSING", "the directory does not exist");
  }
  const workDirectory = join(input.root, input.workDirectory, `store-${randomBytes(6).toString("hex")}`);
  await mkdir(workDirectory, { recursive: true });
  let db: Database | undefined;
  try {
    const source = join(directory, GRAPH_FILE);
    const working = join(workDirectory, GRAPH_FILE);
    const startedEmpty = !(await Bun.file(source).exists());
    if (!startedEmpty) await copyFile(source, working);
    db = new Database(working, { create: true });
    db.run("PRAGMA foreign_keys = ON");
    db.run("PRAGMA journal_mode = WAL");
    db.run("PRAGMA synchronous = NORMAL");
    if (startedEmpty) createGraphSchema(db);
    else if (readGraphSchemaVersion(db) !== GRAPH_SCHEMA_VERSION) {
      throw new GraphRefusal("GRAPH_UNUSABLE", "graph.sqlite has another schema version");
    }
    writeParentRules(db, input.config.allowed_parent_kinds);
    return { db, directory, workDirectory, config: input.config, startedEmpty };
  } catch (error) {
    db?.close();
    await rm(workDirectory, { recursive: true, force: true });
    if (error instanceof SQLiteError) {
      throw new GraphRefusal("GRAPH_UNUSABLE", "graph.sqlite is not a graph store", { cause: error });
    }
    throw error;
  }
}

export async function closeGraphStore(store: GraphStore): Promise<void> {
  // Throws if a statement is still open, so a leaked one fails here instead of leaving the file locked.
  store.db.close(true);
  await rm(store.workDirectory, { recursive: true, force: true });
}
