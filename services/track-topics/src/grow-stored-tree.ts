/** How do a loaded snapshot's graph and vector stores take in one window's stories? */
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { VectorClient } from "./call-vector-api";
import { keepStoredFacts, type StoredStoryFacts } from "./declare-stored-facts";
import type { TopicTree } from "./declare-topic-tree";
import { StoryRowSchema } from "./declare-tree-records";
import { growTopicTree, type Growth, type GrowthInput } from "./grow-topic-tree";
import { readTopicTree } from "./map-tree-records";
import { sameRecipe } from "./name-vector-recipe";
import type { StoreClients } from "./open-store-clients";
import { relateTouchedClusters, type RunRelations } from "./relate-touched-clusters";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

export type StoredGrowthInput =
  Omit<GrowthInput, "tree" | "storedFacts" | "recipeChanged" | "graph" | "vectors" | "prefixes"> & {
    directory: string;
    /** The recipe of the snapshot's stored vectors; null for an empty start. */
    storedRecipe: EncoderRecipe | null;
    recipe: EncoderRecipe;
    clients: StoreClients;
  };

/** A recipe change drops stored vectors, so the facts kept beside them are read first. */
async function readStoredFacts(
  vectors: VectorClient, directory: string, recipe: EncoderRecipe, tree: TopicTree,
): Promise<Map<string, StoredStoryFacts>> {
  await vectors.open(directory, recipe);
  const facts = new Map<string, StoredStoryFacts>();
  for (const row of await vectors.read("stories", [...tree.stories.keys()].sort())) {
    const { story_id, facts: held } = StoryRowSchema.parse(row);
    if (held !== null) facts.set(story_id, keepStoredFacts(held));
  }
  return facts;
}

/** The stores hold the grown tree afterwards, open and unsaved, for the run's later stages. */
export async function growStoredTree(
  input: StoredGrowthInput,
): Promise<{ recipeChanged: boolean; growth: Growth; tree: TopicTree; relations: RunRelations }> {
  const { directory, storedRecipe, recipe, clients: { graph, vectors }, ...rest } = input;
  await graph.open(directory);
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const changed = storedRecipe !== null && !sameRecipe(storedRecipe, recipe);
  const storedFacts = changed ? await readStoredFacts(vectors, directory, storedRecipe, tree) : new Map();
  const opened = await vectors.open(directory, recipe);
  const recipeChanged = changed || opened.stale.length > 0;
  const growth = await growTopicTree({
    ...rest, tree, storedFacts, recipeChanged, graph, vectors,
    prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
  });
  await growth.run.write(tree);
  const { relation_floor, edge_fanout, retrieval_candidates } = rest.settings.tree;
  const relations = await relateTouchedClusters({
    tree, graph, vectors, run: growth.run, stored: stored.memberships,
    compared: new Map(growth.decisions.map(decision =>
      [decision.cluster_id, decision.candidates.map(candidate => candidate.event_id)])),
    lateFacts: rest.facts.keys(), notes: growth.notes,
    published: new Map(rest.stories.map(story => [story.story_id, story])),
    rule: { relation_floor, edge_fanout }, retrievalCandidates: retrieval_candidates,
    baseSnapshotId: rest.baseSnapshotId, now: rest.now,
  });
  await writeTopicTree({
    graph, stored, tree, aliases: growth.aliases, relations: relations.edges,
    changes: [...growth.changes.changes(), ...relations.changes], now: rest.now,
  });
  return { recipeChanged, growth, tree, relations };
}
