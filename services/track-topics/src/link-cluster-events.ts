/** Which event does each arriving story cluster end up in: the one it already has, a joined one or a new one? */
import type { TreeFeature } from "@idhazh/common-contracts";
import { idOfNewEvent } from "./allocate-tree-ids";
import type { VectorClient } from "./call-vector-api";
import { cosine, meanVector } from "./compare-vectors";
import { mergeNames } from "./count-shared-names";
import type { JoinFeatures, JoinScorer } from "./declare-join-scorer";
import {
  addCluster, byObservation, placeStory, storiesOfEvent, type TopicTree, type TreeEvent, type TreeStory,
} from "./declare-topic-tree";
import { keepFirstTexts } from "./find-story-copy";
import type { JoinEvidence } from "./gather-join-evidence";
import type { RunVectors } from "./hold-run-vectors";
import {
  joinStoryCluster, type CandidateEvent, type CandidateScore, type JoinPolicy,
} from "./join-story-cluster";
import { addContributions, extendMean, startEventMemory, type Contribution } from "./keep-event-vectors";
import type { HoldsEdition } from "./keep-editions-apart";
import { measureJoinFeatures, type ArrivingSide } from "./measure-join-features";
import type { ChangeLog } from "./record-graph-changes";
import type { RecoverEvent } from "./recover-cold-events";
import { findCandidateEvents } from "./retrieve-candidate-events";
import { rankScoredCandidates, scoreEventJoin, type ScoredCandidate } from "./score-event-join";

export type ArrivingStory = Omit<TreeStory, "contributes"> & {
  title: string;
  text: string;
  meaning: number[];
  topic: number[];
};

/** What the linker knew about the event it joined, or the closest one it refused, before this cluster arrived. */
export type LinkDecision = {
  cluster_id: string;
  joined: boolean;
  shown: {
    score: CandidateScore; founder_cluster_id: string; cluster_ids: string[]; last_report_at: string;
    /** The scorer's measures, the fixed rule's verdict and, when a scorer joins, its probability. */
    features: TreeFeature[];
  } | null;
  candidates: CandidateScore[];
};

export type LinkContext = {
  tree: TopicTree;
  vectors: Pick<VectorClient, "search">;
  run: RunVectors;
  changes: ChangeLog;
  policy: JoinPolicy & { recent_members: number; retrieval_candidates: number };
  /** The scorer in force; null joins by the fixed rule. */
  scorer: JoinScorer | null;
  evidence: JoinEvidence;
  /** How long an event's own rhythm of reports takes to fade, in days. */
  tauDays: (event: TreeEvent) => number;
  ruleVersion: string;
  /** The fixed rule's name: it alone brings a dormant event back, even while a scorer joins hot events. */
  fixedRuleVersion: string;
  baseSnapshotId: string | null;
  /** Asked only when no hot event passes, it brings a dormant event back into the tree. */
  recover?: RecoverEvent | undefined;
  /** The fixed rule in force, for a replay joining by other floors: a measured pair records its verdict. */
  ruleInForce?: JoinPolicy | undefined;
  /** A cluster never joins an event that holds another edition of one of its series. */
  holdsEdition: HoldsEdition;
};

const contribution = (story: ArrivingStory): Contribution =>
  ({ story_id: story.id, at: story.created_at, names: story.names, meaning: story.meaning, topic: story.topic });

const treeStory = (story: ArrivingStory, contributes: boolean): TreeStory => {
  const { title: _title, text: _text, meaning: _meaning, topic: _topic, ...held } = story;
  return { ...held, contributes };
};

/** The texts the event already counts. */
const eventTexts = (tree: TopicTree, eventId: string) =>
  new Set(storiesOfEvent(tree, eventId).filter(story => story.contributes).map(story => story.text_sha));

/** Places the stories, counting the ones whose text the event had not seen into its vectors. */
async function addToEvent(context: LinkContext, eventId: string, stories: readonly ArrivingStory[]): Promise<void> {
  const { tree, run, policy } = context;
  const counted = keepFirstTexts(stories, eventTexts(tree, eventId));
  const counting = new Set(counted.map(story => story.id));
  for (const story of stories) placeStory(tree, treeStory(story, counting.has(story.id)));
  if (counted.length > 0) {
    const memory = await run.memoryOf(tree, eventId, counted[0]!.meaning);
    run.setEvent(tree, eventId, addContributions(memory, counted.map(contribution), policy.recent_members));
  }
}

async function addToCluster(context: LinkContext, clusterId: string, stories: readonly ArrivingStory[]): Promise<void> {
  const { tree, run } = context;
  const cluster = tree.clusters.get(clusterId)!;
  const own = keepFirstTexts(stories, new Set([...cluster.story_ids].map(id => tree.stories.get(id)!.text_sha)));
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

type Choice = {
  joined: CandidateScore | null;
  /** The joined candidate, else the likeliest or closest one refused. */
  shown: CandidateScore | null;
  features: TreeFeature[];
  weight: { value: number; version: string; kind?: "join_probability" } | null;
};

/**
 * The scorer in force decides, else the fixed rule; either way the pair shown is measured for the judge. `inForce`
 * names the events the rule in force passes.
 */
async function chooseEvent(
  context: LinkContext, arriving: ArrivingSide, rule: { joined: CandidateScore | null; candidates: CandidateScore[] },
  inForce: ReadonlySet<string>,
): Promise<Choice> {
  const { tree, run, scorer, evidence, ruleVersion } = context;
  const measure = async (score: CandidateScore): Promise<JoinFeatures> => {
    const event = tree.events.get(score.event_id)!;
    const { vectors } = await run.memoryOf(tree, score.event_id);
    return measureJoinFeatures({
      score, cluster: arriving, rarity: evidence.rarity,
      runnerUp: Math.max(0, ...rule.candidates
        .filter(other => other.event_id !== score.event_id).map(other => other.similarity)),
      event: await evidence.ofEvent(event, vectors, context.tauDays(event)),
    });
  };
  const listFeatures = (score: CandidateScore, features: JoinFeatures, probability: number | null) =>
    Object.entries({
      ...features, rule_passes: Number(inForce.has(score.event_id)),
      ...probability === null ? {} : { join_probability: probability },
    }).map(([name, value]) => ({ name, value }));

  if (scorer === null) {
    const shown = rule.joined ?? rule.candidates[0] ?? null;
    return {
      joined: rule.joined, shown, features: shown === null ? [] : listFeatures(shown, await measure(shown), null),
      weight: rule.joined === null ? null : { value: rule.joined.similarity, version: ruleVersion },
    };
  }
  const scored: (ScoredCandidate & { score: CandidateScore; features: JoinFeatures })[] = [];
  for (const score of rule.candidates) {
    const features = await measure(score);
    scored.push({
      event_id: score.event_id, probability: scoreEventJoin(scorer, features),
      founder_similarity: score.founder_similarity, score, features,
    });
  }
  // The founder floor still guards against drift: the scorer replaces only the recent-member rule.
  const { ranked, joined } = rankScoredCandidates(scored, {
    founder_floor: context.policy.founder_floor, cut: scorer.cut,
  });
  const best = joined ?? ranked[0];
  return {
    joined: joined?.score ?? null,
    shown: best?.score ?? null,
    features: best === undefined ? [] : listFeatures(best.score, best.features, best.probability),
    weight: joined === null ? null : { value: joined.probability, version: ruleVersion, kind: "join_probability" },
  };
}

async function linkNewCluster(
  context: LinkContext, clusterId: string, stories: readonly ArrivingStory[],
): Promise<LinkDecision> {
  const { tree, run, changes, policy, scorer } = context;
  const own = keepFirstTexts(stories, new Set());
  const centroid = meanVector(own.map(story => story.meaning));
  const central = [...own].sort((a, b) =>
    cosine(b.meaning, centroid) - cosine(a.meaning, centroid) || a.id.localeCompare(b.id))[0]!;
  const found = await findCandidateEvents({
    vectors: context.vectors, tree, changed: run.changed, limit: policy.retrieval_candidates,
    cluster: { centroid, text: central.text, story_ids: stories.map(story => story.id) },
  });
  const names = mergeNames(stories.flatMap(story => story.names));
  const storyIds = stories.map(story => story.id);
  const events: CandidateEvent[] = [];
  for (const candidate of await listCandidates(context, found)) {
    if (!await context.holdsEdition(storyIds, tree.events.get(candidate.event_id)!)) events.push(candidate);
  }
  const rule = joinStoryCluster({ centroid, names }, events, policy);
  const measured = context.ruleInForce === undefined
    ? rule : joinStoryCluster({ centroid, names }, events, context.ruleInForce);
  const inForce = new Set(measured.candidates.filter(one => one.passes).map(one => one.event_id));
  const arriving = context.evidence.ofCluster(
    stories, centroid, Math.min(...stories.map(story => Date.parse(story.published_at))));
  let choice = await chooseEvent(context, arriving, rule, inForce);
  let candidates = rule.candidates;
  // Only joins into hot events are judged, so nothing fits or gates the scorer for a dormant one.
  const recovered = choice.joined !== null || context.recover === undefined ? null : await context.recover({
    id: clusterId, story_ids: storyIds, centroid, names, text: central.text,
    topic: meanVector(own.map(story => story.topic)),
  });
  if (recovered !== null) {
    choice = {
      joined: recovered, shown: recovered, features: [],
      weight: { value: recovered.similarity, version: context.fixedRuleVersion },
    };
    candidates = [recovered, ...rule.candidates];
  }
  const shownEvent = choice.shown === null ? null : tree.events.get(choice.shown.event_id)!;
  const shown = choice.shown === null ? null : {
    score: choice.shown, founder_cluster_id: shownEvent!.founder_cluster_id,
    cluster_ids: [...shownEvent!.cluster_ids].sort(), last_report_at: shownEvent!.last_report_at,
    features: choice.features,
  };
  const founder = own[0]!;
  const cluster = {
    id: clusterId, name: central.title, created_at: stories[0]!.created_at,
    last_report_at: stories.map(story => story.published_at).sort().at(-1)!, contributions: own.length,
  };

  if (choice.joined !== null) {
    const eventId = choice.joined.event_id;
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
    addCluster(tree, { ...cluster, event_id: eventId, weight: choice.weight });
    await addToEvent(context, eventId, stories);
    run.setCluster(clusterId, {
      meaning: extendMean(centroid.map(() => 0), 0, own.map(story => story.meaning)), first_seen_at: cluster.created_at,
    });
    changes.record({
      op: "join", level: "story_cluster", subject_id: clusterId, to_ids: [eventId], weight: choice.weight!.value,
      evidence: {
        founder_similarity: choice.joined.founder_similarity, recent_passed: choice.joined.recent_passed,
        recent_members: choice.joined.recent_members, shared_names: choice.joined.shared_names,
        similarity: choice.joined.similarity,
      },
      reason: choice.weight!.kind === "join_probability"
        ? "passed the founder floor, and the join scorer's probability reached its cut"
        : "passed the founder floor and most recent members",
      rule_version: choice.weight!.version,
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
      evidence: { founder_story_id: founder.id, candidates: candidates.length },
      reason: scorer === null ? "no event passed the join rule" : "no event reached the join scorer's cut",
    });
  }
  return { cluster_id: clusterId, joined: choice.joined !== null, shown, candidates };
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
