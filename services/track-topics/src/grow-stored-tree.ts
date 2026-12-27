/** How do a loaded snapshot's graph and vector stores take in one window's stories? */
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { TopicTree } from "./declare-topic-tree";
import { growTopicTree, type Growth, type GrowthInput } from "./grow-topic-tree";
import { readTopicTree } from "./map-tree-records";
import { sameRecipe } from "./name-vector-recipe";
import type { StoreClients } from "./open-store-clients";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

export type StoredGrowthInput =
  Omit<GrowthInput, "tree" | "recipeChanged" | "graph" | "vectors" | "prefixes"> & {
    directory: string;
    /** The recipe of the snapshot's stored vectors; null for an empty start. */
    storedRecipe: EncoderRecipe | null;
    recipe: EncoderRecipe;
    clients: StoreClients;
  };

/** The stores hold the grown tree afterwards, open and unsaved, for the run's later stages. */
export async function growStoredTree(
  input: StoredGrowthInput,
): Promise<{ recipeChanged: boolean; growth: Growth; tree: TopicTree }> {
  const { directory, storedRecipe, recipe, clients: { graph, vectors }, ...rest } = input;
  await graph.open(directory);
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const changed = storedRecipe !== null && !sameRecipe(storedRecipe, recipe);
  const opened = await vectors.open(directory, recipe);
  const recipeChanged = changed || opened.stale.length > 0;
  const growth = await growTopicTree({
    ...rest, tree, recipeChanged, graph, vectors,
    prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
  });
  await growth.run.write(tree);
  await writeTopicTree({
    graph, stored, tree, aliases: growth.aliases, changes: growth.changes.changes(), now: rest.now,
  });
  return { recipeChanged, growth, tree };
}
