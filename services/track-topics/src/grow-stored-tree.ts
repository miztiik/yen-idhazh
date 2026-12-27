/** How do a loaded snapshot's graph and vector stores take in one window's stories, and let old events go? */
import type { EncoderRecipe } from "@idhazh/store-vectors/contracts";
import type { VectorClient } from "./call-vector-api";
import { keepStoredFacts, type StoredStoryFacts } from "./declare-stored-facts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree } from "./declare-topic-tree";
import { StoryRowSchema } from "./declare-tree-records";
import { growTopicTree, type Growth, type GrowthInput } from "./grow-topic-tree";
import { readTopicTree, type Membership } from "./map-tree-records";
import { measureEventActivity } from "./measure-event-activity";
import { sameRecipe } from "./name-vector-recipe";
import type { StoreClients } from "./open-store-clients";
import { createEventRecovery } from "./recover-cold-events";
import { retireDormantEvents, type Retirement } from "./retire-dormant-events";
import { setEventStates } from "./set-event-state";
import { createWordSplitter } from "./write-event-signatures";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

export type StoredGrowthInput =
  Omit<GrowthInput,
    "tree" | "storedFacts" | "recipeChanged" | "graph" | "vectors" | "prefixes" | "recovery" | "settings"> & {
    directory: string;
    /** The recipe of the snapshot's stored vectors; null for an empty start. */
    storedRecipe: EncoderRecipe | null;
    recipe: EncoderRecipe;
    clients: StoreClients;
    /** First day of the run's window: an event with a story on or after it stays hot. */
    windowFrom: string;
    settings: GrowthInput["settings"] & { vectorizer: Pick<TrackTopicsSettings["topics"]["vectorizer"], "token_pattern"> };
  };

export type Lifecycle = Retirement & { recovered: number };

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
): Promise<{ recipeChanged: boolean; growth: Growth; tree: TopicTree; lifecycle: Lifecycle }> {
  const { directory, storedRecipe, recipe, windowFrom, clients: { graph, vectors, state }, ...rest } = input;
  await graph.open(directory);
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const changed = storedRecipe !== null && !sameRecipe(storedRecipe, recipe);
  const storedFacts = changed ? await readStoredFacts(vectors, directory, storedRecipe, tree) : new Map();
  const opened = await vectors.open(directory, recipe);
  const recipeChanged = changed || opened.stale.length > 0;
  const split = createWordSplitter(rest.settings.vectorizer.token_pattern);
  const recovered = new Map<string, Membership>();
  const growth = await growTopicTree({
    ...rest, tree, storedFacts, recipeChanged, graph, vectors,
    prefixes: { event: recipe.event_prefix, topic: recipe.topic_prefix },
    recovery: ({ run, changes, policy }) => createEventRecovery({
      tree, run, changes, policy, vectors, graph, state, directory, encode: rest.encode, eventPrefix: recipe.event_prefix,
      readDays: rest.readDays, split, settings: rest.settings.tree, now: rest.now, memberships: recovered,
    }),
  });
  const activity = measureEventActivity(tree, Date.parse(rest.now), rest.settings.tree);
  setEventStates(tree, activity, windowFrom, rest.settings.tree);
  await growth.run.write(tree);
  await writeTopicTree({
    graph, stored: { nodes: stored.nodes, memberships: new Map([...stored.memberships, ...recovered]) }, tree,
    aliases: growth.aliases, changes: growth.changes.changes(), now: rest.now,
  });
  const retirement = await retireDormantEvents({
    tree, activity, graph, vectors, state, directory, readDays: rest.readDays, split, settings: rest.settings.tree,
    baseSnapshotId: rest.baseSnapshotId, now: rest.now,
  });
  return { recipeChanged, growth, tree, lifecycle: { ...retirement, recovered: recovered.size } };
}
