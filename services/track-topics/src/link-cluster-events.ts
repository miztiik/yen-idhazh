/** Which event does each arriving story cluster end up in: the one it already has, a joined one or a new one? */
import { idOfNewEvent } from "./allocate-tree-ids";
import type { VectorClient } from "./call-vector-api";
import { cosine, meanVector } from "./compare-vectors";
import { mergeNames } from "./count-shared-names";
import { addCluster, byObservation, placeStory, storiesOfEvent, type TopicTree, type TreeStory } from "./declare-topic-tree";
import { isStoryCopy, type StoryMark } from "./find-story-copy";
import type { RunVectors } from "./hold-run-vectors";
import {
  joinStoryCluster, type CandidateEvent, type CandidateScore, type JoinPolicy,
} from "./join-story-cluster";
import { addContributions, extendMean, startEventMemory, type Contribution } from "./keep-event-vectors";
import type { ChangeLog } from "./record-graph-changes";
import type { RecoverEvent } from "./recover-cold-events";
import { findCandidateEvents } from "./retrieve-candidate-events";

export type ArrivingStory = Omit<TreeStory, "contributes"> & {
  title: string;
  text: string;
  meaning: number[];
  topic: number[];
  mark: StoryMark;
};

/** What the linker knew about the event it joined, or the closest one it refused, before this cluster arrived. */
export type LinkDecision = {
  cluster_id: string;
  joined: boolean;
  shown: { score: CandidateScore; founder_cluster_id: string; cluster_ids: string[]; last_report_at: string } | null;
  candidates: CandidateScore[];
};

export type LinkContext = {
  tree: TopicTree;
  vectors: Pick<VectorClient, "search">;
  run: RunVectors;
  changes: ChangeLog;
  policy: JoinPolicy & { recent_members: number; retrieval_candidates: number; fingerprint_match_floor: number };
  ruleVersion: string;
  baseSnapshotId: string | null;
  /** Asked only when no hot event passes, it brings a dormant event back into the tree. */
  recover?: RecoverEvent | undefined;
};

const contribution = (story: ArrivingStory): Contribution =>
  ({ story_id: story.id, at: story.created_at, names: story.names, meaning: story.meaning, topic: story.topic });

/** Keeps the stories whose text no earlier one holds, adding each kept mark to `earlier`. */
function distinct(stories: readonly ArrivingStory[], earlier: StoryMark[], floor: number): ArrivingStory[] {
  return stories.filter(story => {
    if (isStoryCopy(story.mark, earlier, floor)) return false;
    earlier.push(story.mark);
    return true;
  });
}

const treeStory = (story: ArrivingStory, contributes: boolean): TreeStory => {
  const { title: _title, text: _text, meaning: _meaning, topic: _topic, mark: _mark, ...held } = story;
  return { ...held, contributes };
};

async function eventMarks(context: LinkContext, eventId: string): Promise<StoryMark[]> {
  const counted = storiesOfEvent(context.tree, eventId).filter(story => story.contributes).map(story => story.id);
  return context.run.marksOf(context.tree, counted);
}

/** Places the stories, counting the ones whose text the event had not seen into its vectors. */
async function addToEvent(context: LinkContext, eventId: string, stories: readonly ArrivingStory[]): Promise<void> {
  const { tree, run, policy } = context;
  const counted = distinct(stories, await eventMarks(context, eventId), policy.fingerprint_match_floor);
  const counting = new Set(counted.map(story => story.id));
  for (const story of stories) placeStory(tree, treeStory(story, counting.has(story.id)));
  if (counted.length > 0) {
    const memory = await run.memoryOf(tree, eventId, counted[0]!.meaning);
    run.setEvent(tree, eventId, addContributions(memory, counted.map(contribution), policy.recent_members));
  }
}

async function addToCluster(context: LinkContext, clusterId: string, stories: readonly ArrivingStory[]): Promise<void> {
  const { tree, run, policy } = context;
  const cluster = tree.clusters.get(clusterId)!;
  const before = await run.marksOf(tree, [...cluster.story_ids]);
  const own = distinct(stories, before, policy.fingerprint_match_floor);
  await addToEvent(context, cluster.event_id, stories);
  if (tree.events.get(cluster.event_id)!.cluster_ids.size > 1 && own.length > 0) {
    const held = await run.meanOf(clusterId);
    // A recipe change can leave a cluster with no row, when its earlier stories cannot be read again.
    const [meaning, count] = held === undefined
      ? [own[0]!.meaning.map(() => 0), 0] : [held.meaning, cluster.contributions];
    run.setCluster(clusterId, {
      meaning: extendMean(meaning, count, own.map(story => story.meaning)),
      first_seen_at: held?.first_seen_at ?? cluster.created_at,
    });
  }
  cluster.contributions += own.length;
}

async function listCandidates(context: LinkContext, ids: readonly string[]): Promise<CandidateEvent[]> {
  const candidates: CandidateEvent[] = [];
  await context.run.loadEvents(ids);
  for (const id of ids) {
    if (!await context.run.holds(id)) continue;
    const { vectors, recent } = await context.run.memoryOf(context.tree, id);
    candidates.push({
      event_id: id, founder: vectors.founder, sum: vectors.sum,
      recent: recent.map((entry, index) => ({ vector: vectors.recent[index]!, names: entry.names })),
    });
  }
  return candidates;
}

async function linkNewCluster(
  context: LinkContext, clusterId: string, stories: readonly ArrivingStory[],
): Promise<LinkDecision> {
  const { tree, run, changes, policy } = context;
  const own = distinct(stories, [], policy.fingerprint_match_floor);
  const centroid = meanVector(own.map(story => story.meaning));
  const central = [...own].sort((a, b) =>
    cosine(b.meaning, centroid) - cosine(a.meaning, centroid) || a.id.localeCompare(b.id))[0]!;
  const found = await findCandidateEvents({
    vectors: context.vectors, tree, changed: run.changed, limit: policy.retrieval_candidates,
    cluster: { centroid, text: central.text, story_ids: stories.map(story => story.id) },
  });
  const names = mergeNames(stories.flatMap(story => story.names));
  const hot = joinStoryCluster({ centroid, names }, await listCandidates(context, found), policy);
  const recovered = hot.joined !== null || context.recover === undefined ? null : await context.recover({
    id: clusterId, centroid, names, text: central.text, topic: meanVector(own.map(story => story.topic)),
  });
  const decision = recovered === null ? hot : { joined: recovered, candidates: [recovered, ...hot.candidates] };
  const shownScore = decision.joined ?? decision.candidates[0] ?? null;
  const shownEvent = shownScore === null ? null : tree.events.get(shownScore.event_id)!;
  const shown = shownScore === null ? null : {
    score: shownScore, founder_cluster_id: shownEvent!.founder_cluster_id,
    cluster_ids: [...shownEvent!.cluster_ids].sort(), last_report_at: shownEvent!.last_report_at,
  };
  const founder = own[0]!;
  const cluster = {
    id: clusterId, name: central.title, created_at: stories[0]!.created_at,
    last_report_at: stories.map(story => story.published_at).sort().at(-1)!, contributions: own.length,
  };

  if (decision.joined !== null) {
    const eventId = decision.joined.event_id;
    const event = tree.events.get(eventId)!;
    if (event.cluster_ids.size === 1) {
      // Until now the founder stood for the only cluster, whose mean is the event's; a recovered event's has its own.
      const [first] = event.cluster_ids;
      if (await run.meanOf(first!) === undefined) {
        const { vectors } = await run.memoryOf(tree, eventId);
        run.setCluster(first!, {
          meaning: vectors.sum.map(value => value / Math.max(1, vectors.count)),
          first_seen_at: tree.clusters.get(first!)!.created_at,
        });
      }
    }
    addCluster(tree, { ...cluster, event_id: eventId, weight: { value: decision.joined.similarity, version: context.ruleVersion } });
    await addToEvent(context, eventId, stories);
    run.setCluster(clusterId, {
      meaning: extendMean(centroid.map(() => 0), 0, own.map(story => story.meaning)), first_seen_at: cluster.created_at,
    });
    changes.record({
      op: "join", level: "story_cluster", subject_id: clusterId, to_ids: [eventId], weight: decision.joined.similarity,
      evidence: {
        founder_similarity: decision.joined.founder_similarity, recent_passed: decision.joined.recent_passed,
        recent_members: decision.joined.recent_members, shared_names: decision.joined.shared_names,
      },
      reason: "passed the founder floor and most recent members",
    });
  } else {
    const eventId = idOfNewEvent(clusterId, context.baseSnapshotId);
    tree.events.set(eventId, {
      id: eventId, topic_id: null, topic_weight: null, name: central.title, state: null,
      created_at: founder.created_at, last_report_at: cluster.last_report_at, founder_story_id: founder.id,
      founder_cluster_id: clusterId, recent: [], names: [], named_after: stories.map(story => story.id),
      digest_named: false, weighed: false, cluster_ids: new Set(),
    });
    addCluster(tree, { ...cluster, event_id: eventId, weight: null });
    const counting = new Set(own.map(story => story.id));
    for (const story of stories) placeStory(tree, treeStory(story, counting.has(story.id)));
    run.setEvent(tree, eventId,
      addContributions(startEventMemory(founder.meaning), own.map(contribution), policy.recent_members));
    changes.record({
      op: "create", level: "event", subject_id: eventId, to_ids: [clusterId],
      evidence: { founder_story_id: founder.id, candidates: decision.candidates.length },
      reason: "no event passed the join rule",
    });
  }
  return { cluster_id: clusterId, joined: decision.joined !== null, shown, candidates: decision.candidates };
}

/** Story clusters arrive in the order their first new story was observed. */
export async function linkClusterEvents(
  context: LinkContext, arrivals: readonly ArrivingStory[],
): Promise<LinkDecision[]> {
  const byCluster = new Map<string, ArrivingStory[]>();
  for (const story of [...arrivals].sort(byObservation)) {
    byCluster.set(story.cluster_id, [...byCluster.get(story.cluster_id) ?? [], story]);
  }
  const ordered = [...byCluster].sort(([a, left], [b, right]) => byObservation(left[0]!, right[0]!) || a.localeCompare(b));
  const decisions: LinkDecision[] = [];
  for (const [clusterId, stories] of ordered) {
    if (context.tree.clusters.has(clusterId)) await addToCluster(context, clusterId, stories);
    else decisions.push(await linkNewCluster(context, clusterId, stories));
  }
  return decisions;
}
