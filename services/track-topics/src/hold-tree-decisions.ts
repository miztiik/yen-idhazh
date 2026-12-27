/** How do the score stage and the build stage share how this run's new story clusters joined events? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { TreeDecisionSchema, type TreeDecision } from "./declare-tree-stage-contracts";

/** Kept beside the run's topic map, which its later stages read. */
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
