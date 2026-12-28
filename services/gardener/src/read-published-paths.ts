/** Which files does the publication inventory beside a published tree still name? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PublicationInventorySchema } from "@idhazh/common-contracts/schemas/publication-inventory";
import type { TaskContext } from "./declare-task-context";
import { TaskInputError } from "./declare-task-errors";

const INVENTORY_NAME = "publication.json";

/**
 * The repository paths of the public files the inventory beside `tree` names. `member` is a listed file of that tree:
 * fetching it into a sparse checkout also brings the files of every folder above it, the inventory among them. A
 * missing or unreadable inventory throws, so nothing is deleted on a guess.
 */
export async function readPublishedPaths(context: TaskContext, tree: string, member: string): Promise<ReadonlySet<string>> {
  await context.listing.fetchWithinBudget([], { beside: [member] });
  const publicRoot = tree.slice(0, tree.lastIndexOf("/"));
  const file = `${publicRoot}/${INVENTORY_NAME}`;
  try {
    const { entries = [] } = PublicationInventorySchema.parse(JSON.parse(await readFile(join(context.repo_root, ...file.split("/")), "utf8")));
    return new Set(entries.filter(entry => entry.root === "public").map(entry => `${publicRoot}/${entry.path}`));
  } catch {
    // The cause can quote the file or an absolute path, so it is not kept.
    throw new TaskInputError(`${file} cannot be read as a publication inventory, so no picture is deleted`);
  }
}
