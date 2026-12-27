/** How do the score stage and the build stage share how this run's story clusters joined events and were linked? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import {
  TreeDecisionSchema, TreeRelationSchema, type TreeDecision, type TreeRelation,
} from "./declare-tree-stage-contracts";

/** Kept beside the run's topic map, which its later stages read. */
export const TREE_DECISIONS_FILE = "tree-decisions.json";

/** Each new story cluster's join, and each story cluster pair linked for the first time. */
export type TreeDecisions = { joins: readonly TreeDecision[]; links: readonly TreeRelation[] };

const DecisionsSchema = z.strictObject({ joins: z.array(TreeDecisionSchema), links: z.array(TreeRelationSchema) });

export async function writeTreeDecisions(directory: string, decisions: TreeDecisions): Promise<void> {
  const file = join(directory, TREE_DECISIONS_FILE);
  await writeFile(`${file}.tmp`, JSON.stringify(DecisionsSchema.parse(decisions)));
  await rename(`${file}.tmp`, file);
}

/** Empty for a map no run linked, such as a saved one scored again. */
export async function readTreeDecisions(directory: string): Promise<TreeDecisions> {
  try {
    return DecisionsSchema.parse(JSON.parse(await readFile(join(directory, TREE_DECISIONS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { joins: [], links: [] };
    throw error;
  }
}
