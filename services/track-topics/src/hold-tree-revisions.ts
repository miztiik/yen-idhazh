/** How does the score stage learn which merges and splits the build stage applied? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { TreeRevisionSchema, type TreeRevision } from "./declare-tree-stage-contracts";

/** Kept beside the run's topic map, which its later stages read. */
export const TREE_REVISIONS_FILE = "tree-revisions.json";

const RevisionsSchema = z.array(TreeRevisionSchema);

export async function writeTreeRevisions(directory: string, revisions: readonly TreeRevision[]): Promise<void> {
  const file = join(directory, TREE_REVISIONS_FILE);
  await writeFile(`${file}.tmp`, JSON.stringify(RevisionsSchema.parse(revisions)));
  await rename(`${file}.tmp`, file);
}

/** Null for a map no run revised, such as a saved one scored again. */
export async function readTreeRevisions(directory: string): Promise<TreeRevision[] | null> {
  try {
    return RevisionsSchema.parse(JSON.parse(await readFile(join(directory, TREE_REVISIONS_FILE), "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}
