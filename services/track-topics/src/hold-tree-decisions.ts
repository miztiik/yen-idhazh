/** How do the stages of one run, and placement runs before it, hand on how new story clusters joined and linked? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { z } from "zod";
import {
  TreeDecisionSchema, TreeRelationSchema, type TreeDecision, type TreeRelation,
} from "./declare-tree-stage-contracts";

/** Kept in the run's folder, for its later stages; a placement run uploads it for the next topic map. */
export const TREE_DECISIONS_FILE = "tree-decisions.json";

/** Each new story cluster's join, and each story cluster pair linked for the first time. */
export type TreeDecisions = { joins: readonly TreeDecision[]; links: readonly TreeRelation[] };

const DecisionsSchema = z.strictObject({ joins: z.array(TreeDecisionSchema), links: z.array(TreeRelationSchema) });

// A placement run made before story cluster links uploaded its joins alone, as a list.
const CarriedSchema = z.union([
  DecisionsSchema, z.array(TreeDecisionSchema).transform(joins => ({ joins, links: [] as TreeRelation[] })),
]);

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

/** The named decision files of placement runs; an unreadable one only thins the judge's sample, so it is skipped. */
export async function readCarriedDecisions(files: readonly string[]): Promise<TreeDecisions> {
  const carried: TreeDecisions[] = [];
  for (const file of files) {
    try {
      carried.push(CarriedSchema.parse(JSON.parse(await readFile(file, "utf8"))));
    } catch (error) {
      // Only the error's code or name: a message could quote the file.
      const why = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.name : "unknown");
      writeLogLine(`::warning title=Topic judging::A placement run's joins were not read (${why})`);
    }
  }
  return { joins: carried.flatMap(held => held.joins), links: carried.flatMap(held => held.links) };
}

function keepFirst<Item>(items: readonly Item[], keyOf: (item: Item) => string): Item[] {
  const held = new Map<string, Item>();
  for (const item of items) if (!held.has(keyOf(item))) held.set(keyOf(item), item);
  return [...held.values()];
}

/** One decision for each story cluster, the first, made when the cluster was new, and each link of a pair once. */
export const mergeTreeDecisions = (earlier: TreeDecisions, own: TreeDecisions): TreeDecisions => ({
  joins: keepFirst([...earlier.joins, ...own.joins], decision => decision.cluster_id),
  links: keepFirst([...earlier.links, ...own.links],
    ({ kind, ends }) => JSON.stringify([kind, ...ends.map(end => end.cluster_id)])),
});
