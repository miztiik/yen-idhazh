/** How do the stages of one run, and placement runs before it, hand on how new story clusters joined events? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import { TreeDecisionSchema, type TreeDecision } from "./declare-tree-stage-contracts";

/** Kept in the run's folder, for its later stages; a placement run uploads it for the next topic map. */
export const TREE_DECISIONS_FILE = "tree-decisions.json";

const DecisionsSchema = z.array(TreeDecisionSchema);

export async function writeTreeDecisions(directory: string, decisions: readonly TreeDecision[]): Promise<void> {
  const file = join(directory, TREE_DECISIONS_FILE);
  await writeFile(`${file}.tmp`, JSON.stringify(DecisionsSchema.parse(decisions)));
  await rename(`${file}.tmp`, file);
}

/** Empty for a map no run linked, such as a saved one scored again. */
export async function readTreeDecisions(directory: string): Promise<TreeDecision[]> {
  try {
    return DecisionsSchema.parse(JSON.parse(await readFile(join(directory, TREE_DECISIONS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** The named decision files of placement runs; an unreadable one only thins the judge's sample, so it is skipped. */
export async function readCarriedDecisions(files: readonly string[]): Promise<TreeDecision[]> {
  const carried: TreeDecision[] = [];
  for (const file of files) {
    try {
      carried.push(...DecisionsSchema.parse(JSON.parse(await readFile(file, "utf8"))));
    } catch (error) {
      // Only the error's code or name: a message could quote the file.
      const why = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : "unknown");
      writeLogLine(`::warning title=Topic judging::A placement run's joins were not read (${why})`);
    }
  }
  return carried;
}

/** One decision for each story cluster, the first, made when the cluster was new. */
export const mergeTreeDecisions = (earlier: readonly TreeDecision[], own: readonly TreeDecision[]): TreeDecision[] => {
  const held = new Map<string, TreeDecision>();
  for (const decision of [...earlier, ...own]) {
    if (!held.has(decision.cluster_id)) held.set(decision.cluster_id, decision);
  }
  return [...held.values()];
};
