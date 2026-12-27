/** How does the open store become one checked file in its directory? */
import { rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { checkTreeRules } from "./check-tree-rules";
import { countGraphRecords } from "./count-graph-records";
import type { CheckpointGraphStoreRequest, GraphCounts, GraphViolation } from "./declare-graph-contracts";
import { fileOlderChanges } from "./keep-change-months";
import { GRAPH_FILE, type GraphStore } from "./open-graph-store";
import { dropUnseenProposals } from "./write-graph-proposals";

export type CheckpointOutcome = Readonly<{
  integrity: "valid" | "invalid";
  violations: GraphViolation[];
  violation_count: number;
  file: typeof GRAPH_FILE | null;
  change_files: string[];
  removed_files: string[];
  counts: GraphCounts;
  bytes: number | null;
}>;

const REPORTED_VIOLATIONS = 100;

/** A broken tree writes nothing, so the directory keeps the files it was loaded with. */
export async function checkpointGraphStore(
  store: GraphStore, request: CheckpointGraphStoreRequest, now: Date,
): Promise<CheckpointOutcome> {
  const violations = checkTreeRules(store.db, store.config);
  if (violations.length > 0) {
    return {
      integrity: "invalid", violations: violations.slice(0, REPORTED_VIOLATIONS), violation_count: violations.length,
      file: null, change_files: [], removed_files: [], counts: countGraphRecords(store.db), bytes: null,
    };
  }
  const { change_files, removed_files } = await fileOlderChanges(store.db, store.directory, request, now);
  dropUnseenProposals(store.db);
  const target = join(store.directory, GRAPH_FILE);
  await rm(`${target}.tmp`, { force: true });
  // One compact file with no journal beside it.
  store.db.query("VACUUM INTO ?").run(`${target}.tmp`);
  await rename(`${target}.tmp`, target);
  return {
    integrity: "valid", violations: [], violation_count: 0, file: GRAPH_FILE, change_files, removed_files,
    counts: countGraphRecords(store.db), bytes: (await stat(target)).size,
  };
}
