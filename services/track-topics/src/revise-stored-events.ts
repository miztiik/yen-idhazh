/** How does one run apply its agreed event merges and splits to the stored tree and its vectors? */
import { nameJoinScorer, type JoinScorer } from "./declare-join-scorer";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree } from "./declare-topic-tree";
import type { TreeRevision } from "./declare-tree-stage-contracts";
import type { TreeSettings } from "./declare-tree-settings";
import type { EventPoints } from "./find-event-revisions";
import { holdRunVectors } from "./hold-run-vectors";
import { createEditionCheck } from "./keep-editions-apart";
import { readTopicTree } from "./map-tree-records";
import { measureEventActivity } from "./measure-event-activity";
import { nameRevisionRule } from "./name-revision-rule";
import type { StoreClients } from "./open-store-clients";
import { createTreeVectorReader, type ReadTreeVectors } from "./read-tree-vectors";
import { createChangeLog } from "./record-graph-changes";
import { reviseEventTree, type EventRevisionOutcome } from "./revise-event-tree";
import { scoreClusterPairs } from "./score-cluster-pairs";
import { nextEventState } from "./set-event-state";
import { captureStoredTree, writeTopicTree } from "./write-topic-tree";

/**
 * A split or merge changes what an event holds, so its state is weighed again, a split-off event from nothing.
 * Dormancy is left to the next link stage, which retires what it makes dormant.
 */
function restateRevisedEvents(
  tree: TopicTree, revisions: readonly TreeRevision[], now: string, settings: TreeSettings,
): void {
  if (revisions.length === 0) return;
  const activity = measureEventActivity(tree, Date.parse(now), settings);
  const revised = revisions.flatMap(one => one.kind === "split" ? [one.event_id, one.other_event_id] : [one.event_id]);
  for (const id of new Set(revised)) {
    const event = tree.events.get(id);
    if (event !== undefined) event.state = nextEventState(event.state, activity.get(id)!, settings, true);
  }
}

/** Reads and writes the stores the link stage left open. */
export async function reviseStoredEvents(input: {
  clients: StoreClients;
  window: { from: string; to: string };
  runId: string;
  settings: Pick<TrackTopicsSettings, "events" | "tree"> & {
    labelReuseOverlap: number;
    vectorizer: Pick<TrackTopicsSettings["topics"]["vectorizer"], "token_pattern">;
  };
  /** The join scorer in force; null groups story clusters by the fixed rule. */
  scorer: JoinScorer | null;
  readDays: Parameters<typeof createTreeVectorReader>[0]["readDays"];
  encode: Parameters<typeof createTreeVectorReader>[0]["encode"];
  prefixes: { event: string; topic: string };
  baseSnapshotId: string | null;
  now: string;
  confirmedMerges: readonly (readonly [string, string])[];
}): Promise<EventRevisionOutcome> {
  const { clients: { graph, vectors }, settings, scorer, now, baseSnapshotId } = input;
  const tree = await readTopicTree(graph);
  const stored = captureStoredTree(tree);
  const run = holdRunVectors(vectors);
  const { founder_floor, merge_gap_days, merge_name_max_events, merge_shared_names, merge_split_agreeing_runs } =
    settings.tree;
  const ruleVersion = nameRevisionRule({
    ...settings.events, founder_floor, merge_gap_days, merge_name_max_events, merge_shared_names,
    merge_split_agreeing_runs, ...scorer === null ? {} : { join_scorer: nameJoinScorer(scorer) },
  });
  const changes = createChangeLog({ baseSnapshotId, decidedAt: now, ruleVersion });
  const readVectors: ReadTreeVectors = createTreeVectorReader({
    vectors, readDays: input.readDays, encode: input.encode, prefixes: input.prefixes, reuseStored: true,
  });
  const scoreJoins = scorer === null ? undefined
    : (events: ReadonlyMap<string, EventPoints>, grouped: ReadonlySet<string>) => scoreClusterPairs(
      { tree, vectors, readDays: input.readDays, window: input.window, scorer, settings, now }, events, grouped);
  const outcome = await reviseEventTree({
    tree, run, changes, graph, readVectors, recentMembers: settings.tree.recent_members, baseSnapshotId, now,
    ruleVersion, window: input.window, runId: input.runId, settings, scoreJoins,
    confirmedMerges: input.confirmedMerges,
    holdsEdition: createEditionCheck({ rule: settings.events.series, tree, stories: [], readDays: input.readDays }),
  });
  restateRevisedEvents(tree, outcome.revisions, now, settings.tree);
  await run.write(tree);
  await writeTopicTree({ graph, stored, tree, aliases: outcome.aliases, changes: changes.changes(), now });
  return outcome;
}
