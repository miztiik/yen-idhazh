/** Which events does one run merge or split, once enough runs agree, and what does it keep about each change? */
import type { GraphAlias, GraphProposal } from "@idhazh/store-graph/contracts";
import { mergeEvents, orderByHeir, splitEvent, type EventMoves } from "./apply-event-revisions";
import type { GraphClient } from "./call-graph-api";
import { mergeNames, type Name } from "./count-shared-names";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { byObservation, storiesOfEvent, type TopicTree } from "./declare-topic-tree";
import type { TreeRevision } from "./declare-tree-stage-contracts";
import {
  cacheScores, findEventMerge, findEventSplits, liftedMeaning, mayMerge, plainMeaning,
  type ClusterPoint, type EventMerge, type EventPoints, type EventSplit, type JoinScore, type RevisionRule,
} from "./find-event-revisions";
import { renameMovedEvents } from "./grow-topic-tree";
import type { HoldsEdition } from "./keep-editions-apart";
import { listMergeCandidates } from "./list-merge-candidates";
import { connectedSets } from "./read-labelled-pairs";

const DAY_MS = 86_400_000;
const NEWEST_CLUSTERS = 3;

export type EventRevisionInput = EventMoves & {
  graph: Pick<GraphClient, "writeProposals" | "readRelations" | "readChanges">;
  /** The join score of the scorer in force over the compared events; absent groups story clusters by the fixed rule. */
  scoreJoins?: ((events: ReadonlyMap<string, EventPoints>, grouped: ReadonlySet<string>) => Promise<JoinScore>) | undefined;
  /** Events holding a story of these days are checked. */
  window: { from: string; to: string };
  runId: string;
  settings: Pick<TrackTopicsSettings, "events" | "tree"> & { labelReuseOverlap: number };
  /** Events holding editions of one series never merge. */
  holdsEdition: HoldsEdition;
  /** Pairs of events the judge said tell one happening; no other pair merges. */
  confirmedMerges: readonly (readonly [string, string])[];
};

export type EventRevisionOutcome = {
  aliases: GraphAlias[];
  revisions: TreeRevision[];
  /** Agreed merges that wait for the judge. */
  questions: TreeRevision[];
  checked: number;
  proposed: { merges: number; splits: number };
  held: number;
};

/** Events with a story published in the window. */
export const listShownEvents = (tree: TopicTree, window: { from: string; to: string }) =>
  new Set([...tree.stories.values()].filter(story => story.day >= window.from && story.day <= window.to)
    .map(story => tree.clusters.get(story.cluster_id)!.event_id));

const spanOf = (tree: TopicTree, eventId: string) => {
  const times = storiesOfEvent(tree, eventId).map(story => Date.parse(story.published_at));
  return { first_at: Math.min(...times), last_at: Math.max(...times) };
};

const uniqueNames = (names: readonly Name[]) => mergeNames([...new Map(names.map(name => [name.join("|"), name])).values()]);

async function listEventPoints(input: EventRevisionInput, ids: readonly string[]): Promise<Map<string, EventPoints>> {
  const { tree, run } = input;
  await run.loadEvents(ids);
  await run.loadClusters(ids.flatMap(id => {
    const clusters = tree.events.get(id)!.cluster_ids;
    return clusters.size > 1 ? [...clusters] : [];
  }));
  const points = new Map<string, EventPoints>();
  for (const id of ids) {
    if (!await run.holds(id)) continue;
    const event = tree.events.get(id)!;
    const { vectors } = await run.memoryOf(tree, id);
    const clusters: ClusterPoint[] = [];
    for (const clusterId of event.cluster_ids) {
      const cluster = tree.clusters.get(clusterId)!;
      // A one-cluster event keeps no cluster row: the mean of its own vectors stands for it.
      const meaning = event.cluster_ids.size > 1 ? (await run.meanOf(clusterId))?.meaning
        : vectors.sum.map(value => value / Math.max(1, vectors.count));
      if (meaning === undefined) break;
      clusters.push({
        id: clusterId, meaning, contributions: cluster.contributions, created_at: cluster.created_at,
        names: uniqueNames([...cluster.story_ids].flatMap(story => tree.stories.get(story)!.names)),
        stories: cluster.story_ids.size,
      });
    }
    if (clusters.length < event.cluster_ids.size) continue;
    points.set(id, {
      id, founder: vectors.founder, founder_cluster_id: anchorClusterOf(tree, id), clusters, ...spanOf(tree, id),
    });
  }
  return points;
}

/** A follows or related link between two events' story clusters. */
async function listLinkedEvents(input: EventRevisionInput): Promise<[string, string][]> {
  const eventOf = (cluster: string) => input.tree.clusters.get(cluster)?.event_id;
  return (await input.graph.readRelations()).flatMap((edge): [string, string][] => {
    const [a, b] = [eventOf(edge.source_id), eventOf(edge.target_id)];
    return a !== undefined && b !== undefined && a !== b ? [[a, b]] : [];
  });
}

/** Pairs close enough in time to compare, among events sharing rare names or whose story clusters are linked. */
async function listPairs(input: EventRevisionInput, checked: ReadonlySet<string>, rule: RevisionRule) {
  const { tree, settings } = input;
  const names = new Map([...tree.events.keys()].map(id =>
    [id, uniqueNames(storiesOfEvent(tree, id).flatMap(story => story.names))]));
  const pairs = listMergeCandidates({
    names, related: await listLinkedEvents(input), checked,
    maxHolders: settings.tree.merge_name_max_events, sharedNames: settings.tree.merge_shared_names,
  });
  const spans = new Map([...new Set(pairs.flat())].map(id => [id, spanOf(tree, id)]));
  return pairs.filter(([a, b]) => Math.max(spans.get(a)!.first_at, spans.get(b)!.first_at)
    - Math.min(spans.get(a)!.last_at, spans.get(b)!.last_at) <= rule.merge_gap_days * DAY_MS);
}

const keyOf = (kind: GraphProposal["kind"], ids: readonly string[]) => `${kind} ${[...ids].sort().join(" ")}`;

/**
 * The cluster holding the founding report, else the founding cluster, else the oldest one: an event that came back
 * from dormancy may hold neither.
 */
function anchorClusterOf(tree: TopicTree, eventId: string): string {
  const event = tree.events.get(eventId)!;
  const held = tree.stories.get(event.founder_story_id)?.cluster_id;
  if (held !== undefined && event.cluster_ids.has(held)) return held;
  if (event.cluster_ids.has(event.founder_cluster_id)) return event.founder_cluster_id;
  return [...event.cluster_ids].map(id => tree.clusters.get(id)!)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0]!.id;
}

/** The story that shows a cluster to the judge: the event's founding report in its cluster, else its latest one. */
function shownReport(tree: TopicTree, clusterId: string, founderStoryId: string) {
  const stories = [...tree.clusters.get(clusterId)!.story_ids].map(id => tree.stories.get(id)!).sort(byObservation);
  const story = stories.find(held => held.id === founderStoryId)
    ?? stories.reduce((latest, held) => held.published_at > latest.published_at ? held : latest);
  return { cluster_id: clusterId, story_id: story.id, day: story.day };
}

/** The kept event's founding report, then its newest clusters' reports, leaving out the moved ones. */
function keptReports(tree: TopicTree, eventId: string, moved: ReadonlySet<string>) {
  const event = tree.events.get(eventId)!;
  const anchor = anchorClusterOf(tree, eventId);
  const newest = [...event.cluster_ids].filter(id => id !== anchor && !moved.has(id))
    .map(id => tree.clusters.get(id)!)
    .sort((a, b) => b.last_report_at.localeCompare(a.last_report_at) || a.id.localeCompare(b.id))
    .slice(0, NEWEST_CLUSTERS).map(cluster => cluster.id);
  return [anchor, ...newest].map(id => shownReport(tree, id, event.founder_story_id));
}

/** Merge changes of the recent past, so a split that moves their clusters out again counts as a reversal. */
async function listRecentMerges(input: EventRevisionInput): Promise<Map<string, Set<string>>> {
  const since = new Date(Date.parse(input.now) - input.settings.tree.reversal_days * DAY_MS).toISOString();
  const moved = new Map<string, Set<string>>();
  for (const change of await input.graph.readChanges(since)) {
    if (change.op !== "merge" || change.level !== "event") continue;
    const clusters = change.evidence.story_cluster_ids;
    if (!Array.isArray(clusters)) continue;
    const held = moved.get(change.subject_id) ?? new Set<string>();
    for (const id of clusters) if (typeof id === "string") held.add(id);
    moved.set(change.subject_id, held);
  }
  return moved;
}

async function applySplits(input: EventRevisionInput, splits: readonly EventSplit[], agreeing: number) {
  if (splits.length === 0) return [];
  const merged = await listRecentMerges(input);
  const revisions: TreeRevision[] = [];
  for (const split of splits) {
    const other = await splitEvent(input, split,
      { agreeing_runs: agreeing, founder_similarity: split.founder_similarity });
    if (other === null) continue;
    const founding = input.tree.events.get(other)!;
    revisions.push({
      kind: "split", event_id: split.event_id, other_event_id: other, cluster_ids: [...split.cluster_ids].sort(),
      reverses_merge: split.cluster_ids.some(id => merged.get(split.event_id)?.has(id) === true),
      report: shownReport(input.tree, founding.founder_cluster_id, founding.founder_story_id),
      members: keptReports(input.tree, split.event_id, new Set()),
    });
  }
  renameMovedEvents(input.tree, input.changes, new Set(revisions.map(revision => revision.event_id)),
    input.settings.labelReuseOverlap);
  return revisions;
}

/**
 * Agreed pairs chain events together, but an alias lasts for ever, so of each chain only the events that would merge
 * with the heir on their own move into it; the rest stay as they are.
 */
async function applyMerges(
  input: EventRevisionInput, merges: readonly EventMerge[], agreeing: number,
  mergesWith: (heldIds: readonly string[], otherId: string) => Promise<boolean>,
) {
  const { tree } = input;
  const aliases: GraphAlias[] = [];
  const revisions: TreeRevision[] = [];
  const sets = connectedSets(merges.map(merge => ({ a: merge.event_ids[0], b: merge.event_ids[1] })));
  for (const set of sets.map(held => held.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!))) {
    const [heirId, ...others] = orderByHeir(tree, set);
    const ids = [heirId!];
    for (const other of others) if (await mergesWith(ids, other)) ids.push(other);
    if (ids.length < 2) continue;
    const before = new Map(ids.map(id => {
      const event = tree.events.get(id)!;
      const report = shownReport(tree, anchorClusterOf(tree, id), event.founder_story_id);
      return [id, { report, clusters: [...event.cluster_ids].sort() }] as const;
    }));
    const applied = await mergeEvents(input, ids, { agreeing_runs: agreeing });
    if (applied === null) continue;
    aliases.push(...applied.aliases);
    for (const { old_id } of applied.aliases) {
      const { report, clusters } = before.get(old_id)!;
      revisions.push({
        kind: "merge", event_id: applied.heir, other_event_id: old_id, cluster_ids: clusters, reverses_merge: false,
        report, members: keptReports(tree, applied.heir, new Set(clusters)),
      });
    }
  }
  return { aliases, revisions };
}

/** The later founding report asked against the earlier one: do they tell one happening? */
function mergeQuestion(tree: TopicTree, ids: readonly [string, string]): TreeRevision {
  const founded = (id: string) => tree.events.get(id)!.created_at;
  const [earlier, later] = [...ids].sort((a, b) => founded(a).localeCompare(founded(b)) || a.localeCompare(b));
  const founding = (id: string) => shownReport(tree, anchorClusterOf(tree, id), tree.events.get(id)!.founder_story_id);
  return {
    kind: "proposal", event_id: earlier!, other_event_id: later!,
    cluster_ids: [...tree.events.get(later!)!.cluster_ids].sort(), reverses_merge: false,
    report: founding(later!), members: [founding(earlier!)],
  };
}

export async function reviseEventTree(input: EventRevisionInput): Promise<EventRevisionOutcome> {
  const { tree, settings, graph, runId } = input;
  const rule: RevisionRule = {
    ...settings.events, founder_floor: settings.tree.founder_floor, merge_gap_days: settings.tree.merge_gap_days,
  };
  const inOneSeries = (a: string, b: string) => input.holdsEdition(tree.events.get(a)!, tree.events.get(b)!);
  const shown = listShownEvents(tree, input.window);
  const pairs = await listPairs(input, shown, rule);
  const points = await listEventPoints(input, [...new Set([...shown, ...pairs.flat()])].sort());
  // Only events compared here may drop a held proposal.
  const checked = [...shown].filter(id => points.has(id)).sort();
  const comparable: [EventPoints, EventPoints][] = [];
  for (const [a, b] of pairs) {
    const [left, right] = [points.get(a), points.get(b)];
    if (left === undefined || right === undefined || !mayMerge(left, right, rule) || await inOneSeries(a, b)) continue;
    comparable.push([left, right]);
  }
  const grouped = new Set([
    ...checked.filter(id => points.get(id)!.clusters.length > 1), ...comparable.flat().map(event => event.id),
  ]);
  const scored = grouped.size === 0 ? undefined : await input.scoreJoins?.(points, grouped);
  const splitJoins = cacheScores(scored ?? plainMeaning(rule));
  const mergeJoins = scored === undefined ? cacheScores(liftedMeaning(rule)) : splitJoins;

  const found: Awaited<ReturnType<typeof findEventSplits>>[] = [];
  for (const id of checked) found.push(await findEventSplits(points.get(id)!, rule, splitJoins));
  const splits = found.flatMap(result => result.splits);
  const merges: EventMerge[] = [];
  for (const [a, b] of comparable) {
    const merge = await findEventMerge(a, b, rule, mergeJoins);
    if (merge !== null) merges.push(merge);
  }
  // A split is named by every cluster that leaves, so runs agree only on the same split.
  const splitNodes = (split: EventSplit) => [split.event_id, ...split.cluster_ids];
  const proposed = await graph.writeProposals(runId, [
    ...splits.map(split => ({ kind: "split" as const, node_ids: splitNodes(split) })),
    ...merges.map(merge => ({ kind: "merge" as const, node_ids: merge.event_ids })),
  ], checked);
  const needed = settings.tree.merge_split_agreeing_runs;
  const agreed = new Set(proposed.filter(proposal => proposal.agreeing_runs >= needed)
    .map(proposal => keyOf(proposal.kind, proposal.node_ids)));

  // Splits first, so a part that leaves does not travel with a merge of the event it left.
  const split = await applySplits(input,
    splits.filter(one => agreed.has(keyOf("split", splitNodes(one)))), needed);
  const afterSplits = (id: string): EventPoints => {
    const held = tree.events.get(id)!.cluster_ids;
    return { ...points.get(id)!, clusters: points.get(id)!.clusters.filter(c => held.has(c.id)), ...spanOf(tree, id) };
  };
  const agreedMerges = merges.filter(one => agreed.has(keyOf("merge", one.event_ids)));
  const confirmed = new Set(input.confirmedMerges.map(pair => keyOf("merge", pair)));
  const judged = (ids: readonly string[]) => confirmed.has(keyOf("merge", ids));
  const questions = agreedMerges.filter(one => !judged(one.event_ids)).map(one => mergeQuestion(tree, one.event_ids));
  const merged = await applyMerges(input, agreedMerges.filter(one => judged(one.event_ids)), needed,
    async (held, other) => {
      if (!judged([held[0]!, other])) return false;
      if (await findEventMerge(afterSplits(held[0]!), afterSplits(other), rule, mergeJoins) === null) return false;
      for (const id of held) if (await inOneSeries(id, other)) return false;
      return true;
    });
  return {
    aliases: merged.aliases,
    revisions: [...split, ...merged.revisions],
    questions,
    checked: checked.length,
    proposed: { merges: merges.length, splits: splits.length },
    held: found.filter(result => result.held).length,
  };
}
