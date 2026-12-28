/** How does one run apply its agreed topic merges and splits to the stored tree, between full fits? */
import type { BuildTopicMapRequest, PreviousTopicMap, Recipe } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { IntruderResult } from "./declare-tree-stage-contracts";
import { readTopicTree } from "./map-tree-records";
import { nameRevisionRule } from "./name-revision-rule";
import { nameTopicRule } from "./name-topic-rule";
import type { StoreClients } from "./open-store-clients";
import { planTreeFit } from "./plan-topic-run";
import { lastFullFit } from "./read-fit-history";
import { createChangeLog } from "./record-graph-changes";
import { reviseTopicTree, type TopicRevisionOutcome } from "./revise-topic-tree";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

/** Reads and writes the stores the link stage left open; a run about to fit every topic again revises none. */
export async function reviseStoredTopics(input: {
  clients: StoreClients;
  window: { from: string; to: string };
  runId: string;
  settings: TrackTopicsSettings;
  intruder: readonly IntruderResult[];
  mode: BuildTopicMapRequest["mode"];
  previous: PreviousTopicMap | null;
  recipeChanged: boolean;
  /** The recipe of the map this run builds. */
  recipe: Recipe;
  baseSnapshotId: string | null;
  now: string;
  signal: AbortSignal;
}): Promise<TopicRevisionOutcome | null> {
  const { clients: { graph, vectors }, settings, now, baseSnapshotId, window } = input;
  const tree = await readTopicTree(graph);
  const fit = planTreeFit({
    lastFit: lastFullFit(tree), recipeChanged: input.recipeChanged, previous: input.previous, mode: input.mode,
    recipe: input.recipe, day: window.to, fitEveryDays: settings.cadence.fit_every_days,
  });
  if (fit !== null) return null;
  const stored = captureStoredTree(tree);
  const { topic_term_count, topic_shared_terms, intruder_min_readings, intruder_accuracy_floor,
    merge_split_agreeing_runs } = settings.tree;
  const changes = createChangeLog({
    baseSnapshotId, decidedAt: now, ruleVersion: nameRevisionRule({
      ...settings.topics.hdbscan, topic_term_count, topic_shared_terms, intruder_min_readings, intruder_accuracy_floor,
      merge_split_agreeing_runs,
    }),
  });
  const outcome = await reviseTopicTree({
    tree, vectors, graph, window, runId: input.runId, settings, intruder: input.intruder, changes,
    ruleVersion: nameTopicRule(settings.topics), baseSnapshotId, day: window.to, now, signal: input.signal,
  });
  await writeTopicTree({ graph, stored, tree, aliases: outcome.aliases, changes: changes.changes(), now });
  return outcome;
}
