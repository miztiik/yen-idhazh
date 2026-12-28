/** How do a loaded snapshot's graph and vector stores take in one window's stories, and let old events go? */
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { TopicTree } from "./declare-topic-tree";
import { StoryRowSchema } from "./declare-tree-records";
import { growTopicTree, type Growth, type GrowthInput } from "./grow-topic-tree";
import { readTopicTree, type Membership } from "./map-tree-records";
import { measureEventActivity } from "./measure-event-activity";
import { sameRecipe } from "./name-vector-recipe";
import type { StoreClients } from "./open-store-clients";
import { relateTouchedClusters, type RunRelations } from "./relate-touched-clusters";
import { createEventRecovery } from "./recover-cold-events";
import { retireDormantEvents, type Retirement } from "./retire-dormant-events";
import { setEventStates } from "./set-event-state";
import { createWordSplitter } from "./write-event-signatures";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

export type StoredGrowthInput =
  Omit<GrowthInput, "tree" | "recipeChanged" | "graph" | "vectors" | "prefixes" | "recovery" | "storedFacts"> & {
    directory: string;
    /** The recipe of the snapshot's stored vectors; null for an empty start. */
    storedRecipe: EncoderRecipe | null;
    recipe: EncoderRecipe;
    clients: StoreClients;
    /** First day of the run's window: an event with a story on or after it stays hot. */
    windowFrom: string;
  };

export type Lifecycle = Retirement & { recovered: number };

/** The facts the tree's story rows hold, as far as the open store reads them. */
async function readRowFacts(vectors: StoreClients["vectors"], tree: TopicTree) {
  const rows = (await vectors.read("stories", [...tree.stories.keys()])).map(row => StoryRowSchema.parse(row));
  return new Map(rows.flatMap(row => row.facts === null ? [] : [[row.story_id, row.facts] as const]));
}

/** The stores hold the grown tree afterwards, open and unsaved, for the run's later stages. */
export async function growStoredTree(
  input: StoredGrowthInput,
): Promise<{ recipeChanged: boolean; growth: Growth; tree: TopicTree; relations: RunRelations; lifecycle: Lifecycle }> {
  const { directory, storedRecipe, recipe, windowFrom, clients: { graph, vectors, state }, ...rest } = input;
  await graph.open(directory);
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const changed = storedRecipe !== null && !sameRecipe(storedRecipe, recipe);
  // A new recipe reads no stored row and writes every one again, so their facts are read first, under the old recipe.
  let storedFacts: Awaited<ReturnType<typeof readRowFacts>> | null = null;
  if (changed) {
    await vectors.open(directory, storedRecipe);
    storedFacts = await readRowFacts(vectors, tree);
  }
  const opened = await vectors.open(directory, recipe);
  const recipeChanged = changed || opened.stale.length > 0;
  // With only some weeks stale, the others still read under this recipe.
  storedFacts ??= recipeChanged ? await readRowFacts(vectors, tree) : new Map();
  const split = createWordSplitter(rest.settings.vectorizer.token_pattern);
  const recoveredMemberships = new Map<string, Membership>();
  const growth = await growTopicTree({
    ...rest, tree, recipeChanged, graph, vectors, storedFacts,
    prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
    recovery: ({ run, changes, policy, holdsEdition }) => createEventRecovery({
      tree, run, changes, policy, vectors, graph, state, directory, encode: rest.encode, eventPrefix: recipe.event_prefix,
      readDays: rest.readDays, split, settings: rest.settings.tree, now: rest.now, memberships: recoveredMemberships,
      holdsEdition,
    }),
  });
  const activity = measureEventActivity(tree, Date.parse(rest.now), rest.settings.tree);
  setEventStates(tree, activity, windowFrom, rest.settings.tree);
  await growth.run.write(tree);
  const { relation_floor, edge_fanout, retrieval_candidates } = rest.settings.tree;
  const relations = await relateTouchedClusters({
    tree, graph, vectors, run: growth.run, stored: stored.memberships,
    compared: new Map(growth.decisions.map(decision =>
      [decision.cluster_id, decision.candidates.map(candidate => candidate.event_id)])),
    published: new Map(rest.stories.map(story => [story.story_id, story])),
    rule: { relation_floor, edge_fanout }, retrievalCandidates: retrieval_candidates,
    baseSnapshotId: rest.baseSnapshotId, now: rest.now,
  });
  await writeTopicTree({
    graph, stored: { nodes: stored.nodes, memberships: new Map([...stored.memberships, ...recoveredMemberships]) }, tree,
    aliases: growth.aliases, relations: relations.edges,
    changes: [...growth.changes.changes(), ...relations.changes], now: rest.now,
  });
  const retirement = await retireDormantEvents({
    tree, activity, graph, vectors, state, directory, readDays: rest.readDays, split, settings: rest.settings.tree,
    baseSnapshotId: rest.baseSnapshotId, now: rest.now,
  });
  // The memberships hold only the events a topic holds, so the recoveries are counted from the changes.
  const recovered = growth.changes.changes().filter(change => change.op === "recover").length;
  return { recipeChanged, growth, tree, relations, lifecycle: { ...retirement, recovered } };
}
