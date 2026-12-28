/** What does one run's window of stories add to, move in or change of the loaded topic tree? */
import { deriveUrlKey, type StoryFacts } from "@idhazh/common-contracts";
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { idOfUnplacedCluster } from "./allocate-tree-ids";
import { applyClusterMoves, mergeEmptiedEvents } from "./apply-cluster-moves";
import { documentText } from "./read-story-document";
import type { GraphClient } from "./call-graph-api";
import type { VectorClient } from "./call-vector-api";
import type { StoryNameRule } from "./declare-fact-settings";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree, TreeStory } from "./declare-topic-tree";
import { nameJoinScorer, type JoinScorer } from "./declare-join-scorer";
import type { TreeSettings } from "./declare-tree-settings";
import { markText } from "./find-story-copy";
import { createJoinEvidence, weighStoryTerms } from "./gather-join-evidence";
import { holdRunVectors, type RunVectors } from "./hold-run-vectors";
import { nameJoinRule, type JoinPolicy } from "./join-story-cluster";
import { createEditionCheck, type HoldsEdition } from "./keep-editions-apart";
import { keepsName } from "./keep-node-name";
import { keepStoryFacts, type KeptStoryFacts } from "./keep-story-facts";
import { linkClusterEvents, type ArrivingStory, type LinkContext, type LinkDecision } from "./link-cluster-events";
import { listStoryNames } from "./list-story-names";
import { measureEventActivity } from "./measure-event-activity";
import { measureOwnTauDays } from "./measure-join-tau";
import { createTreeVectorReader, type Encode } from "./read-tree-vectors";
import { createStoryTextsReader } from "./read-story-texts";
import { rebuildEventVectors } from "./rebuild-event-vectors";
import { createChangeLog, type ChangeLog } from "./record-graph-changes";
import type { RecoverEvent } from "./recover-cold-events";
import type { ClusterMembership } from "./resolve-cluster-membership";
import { takeLateFacts } from "./take-late-facts";
import { weighClusterNameRarity } from "./weigh-shared-entities";

export type GrowthInput = {
  tree: TopicTree;
  stories: readonly Story[];
  membership: ClusterMembership;
  /** What the digest runs read in the full articles of some stories, keyed by story ID. */
  facts?: readonly StoryFacts[] | undefined;
  /** The facts story rows already held, which a rewrite of every row carries over. */
  storedFacts?: ReadonlyMap<string, KeptStoryFacts> | undefined;
  recipeChanged: boolean;
  graph: Pick<GraphClient, "resolveIds">;
  vectors: VectorClient;
  encode: Encode;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  prefixes: { event: string; topic: string };
  settings: {
    events: TrackTopicsSettings["events"]; tree: TreeSettings; labelReuseOverlap: number;
    /** The topic vectorizer's word pattern, which the join evidence and event signatures split text by. */
    vectorizer: Pick<TrackTopicsSettings["topics"]["vectorizer"], "token_pattern">;
    /** The join scorer in force; null joins by the fixed rule. */
    scorer: JoinScorer | null;
    /** Which facts names join stories; none leaves headline and summary names alone. */
    factNames?: StoryNameRule | null | undefined;
  };
  baseSnapshotId: string | null;
  now: string;
  /** Builds how a dormant event comes back, over this run's vectors and changes. */
  recovery?: ((held: {
    run: RunVectors; changes: ChangeLog; policy: JoinPolicy; holdsEdition: HoldsEdition;
  }) => RecoverEvent) | undefined;
};

export type Growth = {
  run: RunVectors;
  changes: ChangeLog;
  /** Story cluster aliases before event aliases, so no alias finds members left. */
  aliases: GraphAlias[];
  decisions: LinkDecision[];
  /** Window stories the encoder skipped, which stay outside the tree. */
  unresolved: number;
  /** Stories of the tree whose facts this run took. */
  factsTaken: string[];
};

const instantOf = (value: string | null | undefined, day: string) => new Date(value ?? `${day}T00:00:00Z`).toISOString();

async function clusterDestinations(input: GrowthInput, fresh: readonly Story[]) {
  const { tree, membership } = input;
  const survivor = (id: string) => membership.mergedInto.get(id) ?? id;
  const wanted = new Map<string, string>();
  for (const story of tree.stories.values()) {
    wanted.set(story.id, survivor(membership.clusterOf.get(story.url_key) ?? story.cluster_id));
  }
  for (const story of fresh) {
    const key = deriveUrlKey(story.url);
    wanted.set(story.story_id, survivor(membership.clusterOf.get(key) ?? idOfUnplacedCluster(key)));
  }
  // An ID the tree merged away earlier lives on as its heir.
  const unknown = [...new Set(wanted.values())].filter(id => !tree.clusters.has(id));
  const resolved = await input.graph.resolveIds(unknown);
  return new Map([...wanted].map(([story, id]) => [story, resolved.get(id) ?? id]));
}

async function storeStories(vectors: VectorClient, rows: readonly object[]) {
  const refused = (await vectors.upsert("stories", "story_id", rows))
    // Older than the kept weeks: not searched again, and the event keeps what it counted.
    .filter(row => row.code !== "OUTSIDE_KEPT_WEEKS");
  if (refused.length > 0) throw new Error(`store-vectors refused ${refused.length} story rows: ${refused[0]!.code}`);
}

export function renameMovedEvents(tree: TopicTree, changes: ChangeLog, events: Iterable<string>, overlap: number): void {
  for (const id of events) {
    const event = tree.events.get(id);
    if (event === undefined) continue;
    const members = new Set([...event.cluster_ids].flatMap(cluster => [...tree.clusters.get(cluster)!.story_ids]));
    if (keepsName(event.named_after, members, overlap)) continue;
    const largest = [...event.cluster_ids].map(cluster => tree.clusters.get(cluster)!)
      .sort((a, b) => b.story_ids.size - a.story_ids.size || a.id.localeCompare(b.id))[0]!;
    event.name = largest.name;
    event.named_after = [...largest.story_ids].sort();
    event.digest_named = false;
    changes.record({
      op: "rename", level: "event", subject_id: id, to_ids: [largest.id], reason: "it kept too few of its named stories",
    });
  }
}

export async function growTopicTree(input: GrowthInput): Promise<Growth> {
  const { tree, settings, vectors, recipeChanged } = input;
  const policy = {
    founder_floor: settings.tree.founder_floor, link_similarity: settings.events.link_similarity,
    anchored_similarity: settings.events.anchored_similarity, anchored_shared: settings.events.anchored_shared,
    recent_members: settings.tree.recent_members, retrieval_candidates: settings.tree.retrieval_candidates,
  };
  const fixedRuleVersion = nameJoinRule({
    founder_floor: policy.founder_floor, link_similarity: policy.link_similarity,
    anchored_similarity: policy.anchored_similarity, anchored_shared: policy.anchored_shared,
    recent_members: policy.recent_members, series: settings.events.series,
  });
  const ruleVersion = settings.scorer === null ? fixedRuleVersion : nameJoinScorer(settings.scorer);
  const changes = createChangeLog({ baseSnapshotId: input.baseSnapshotId, decidedAt: input.now, ruleVersion });
  const fresh = input.stories.filter(story => !tree.stories.has(story.story_id));
  const destinations = await clusterDestinations(input, fresh);
  const facts = new Map((input.facts ?? []).map(one => [one.story_key, one]));
  const factNames = settings.factNames ?? null;
  // Rows take only what the public snapshot may keep.
  const kept = new Map(factNames === null ? []
    : [...facts].map(([id, one]) => [id, keepStoryFacts(one, factNames)] as const));

  const texts = fresh.map(story => documentText(story));
  const meanings = await input.encode(texts.map(text => input.prefixes.event + text));
  const topicVectors = await input.encode(texts.map(text => input.prefixes.topic + text));
  const arrivals: ArrivingStory[] = [];
  const rows: object[] = [];
  fresh.forEach((story, index) => {
    const [meaning, topic] = [meanings[index], topicVectors[index]];
    if (!meaning || !topic) return;
    const key = deriveUrlKey(story.url);
    const text = texts[index]!;
    const created_at = input.membership.acceptedAt.get(key) ?? instantOf(story.published_at, story.date);
    arrivals.push({
      id: story.story_id, cluster_id: destinations.get(story.story_id)!, created_at,
      published_at: instantOf(story.published_at, story.date), day: story.date, url_key: key, text_sha: markText(text),
      names: listStoryNames(story, facts.get(story.story_id), factNames), title: story.title, text, meaning, topic,
    });
    rows.push({ story_id: story.story_id, text, meaning, facts: kept.get(story.story_id) ?? null,
      observed_at: created_at });
  });
  // Stored before linking, so this run's own stories are searched too.
  await storeStories(vectors, rows);

  const run = holdRunVectors(vectors);
  const readVectors = createTreeVectorReader({
    vectors, readDays: input.readDays, encode: input.encode, prefixes: input.prefixes, reuseStored: !recipeChanged,
  });
  const rebuild = (eventId: string, founder: number[] | null) => rebuildEventVectors({
    tree, run, eventId, founder, readVectors, recentMembers: settings.tree.recent_members,
  });

  if (recipeChanged) {
    const held = [...tree.stories.values()];
    const embedded = await readVectors(held);
    await storeStories(vectors, held.flatMap((story: TreeStory) => {
      const found = embedded.get(story.id);
      return found === undefined ? [] : [{
        story_id: story.id, text: found.text, meaning: found.meaning,
        facts: kept.get(story.id) ?? input.storedFacts?.get(story.id) ?? null, observed_at: story.created_at,
      }];
    }));
    for (const id of [...tree.events.keys()].sort()) await rebuild(id, null);
  }
  // Before linking, so names learnt late count in this run's joins.
  await storeStories(vectors, await takeLateFacts({
    tree, stories: input.stories, facts, kept, rule: factNames, vectors, run,
  }));

  const moving = new Map([...destinations]
    .filter(([story, cluster]) => tree.stories.has(story) && tree.stories.get(story)!.cluster_id !== cluster));
  // A cluster losing reports takes its new ones before the moves, so it is never merged away and then made again.
  const losing = new Set([...moving.keys()].map(story => tree.stories.get(story)!.cluster_id));
  const published = new Map(input.stories.map(story => [story.story_id, story]));
  const evidence = createJoinEvidence({
    weigh: weighStoryTerms([...[...tree.stories.values()].flatMap(story => {
      const found = published.get(story.id);
      return found === undefined ? [] : [{ id: story.id, text: documentText(found), names: story.names }];
    }), ...arrivals], settings.vectorizer.token_pattern),
    rarity: weighClusterNameRarity([...tree.stories.values(), ...arrivals]),
    readStoryTexts: createStoryTextsReader(vectors, new Map(arrivals.map(story => [story.id, story.text]))),
  });
  // Each event's rhythm before this run's stories join it.
  const rhythm = measureEventActivity(tree, Date.parse(input.now), settings.tree);
  // A dormant event comes back by the fixed rule, so the changes its recovery records name that rule.
  const byFixedRule: ChangeLog = {
    ...changes, record: entry => changes.record({ ...entry, rule_version: fixedRuleVersion }),
  };
  const holdsEdition = createEditionCheck({
    rule: settings.events.series, tree, stories: input.stories, readDays: input.readDays,
  });
  const linking: LinkContext = {
    tree, vectors, run, changes, policy, ruleVersion, fixedRuleVersion, baseSnapshotId: input.baseSnapshotId,
    scorer: settings.scorer, evidence, holdsEdition,
    tauDays: event => rhythm.get(event.id)?.tau_days ?? measureOwnTauDays(tree, event, settings.tree),
    recover: input.recovery?.({ run, changes: byFixedRule, policy, holdsEdition }),
  };
  await linkClusterEvents(linking, arrivals.filter(story => losing.has(story.cluster_id)));
  const moves = await applyClusterMoves({
    tree, run, changes, destinations: moving, readVectors, readDays: input.readDays, now: input.now,
  });
  const eventAliases = mergeEmptiedEvents({ tree, run, changes, emptied: moves.emptied, now: input.now });
  // Rebuilt before linking, so a split part is judged without its own reports in the event it left.
  for (const id of [...moves.touched].sort()) {
    if (!tree.events.has(id)) continue;
    const { vectors: { founder } } = await run.memoryOf(tree, id);
    await rebuild(id, founder);
  }
  const decisions = await linkClusterEvents(
    linking, [...arrivals.filter(story => !losing.has(story.cluster_id)), ...moves.arrivals]);
  renameMovedEvents(tree, changes, moves.touched, settings.labelReuseOverlap);

  return {
    run, changes, aliases: [...moves.aliases, ...eventAliases], decisions, unresolved: fresh.length - rows.length,
    factsTaken: [...kept.keys()].filter(id => tree.stories.has(id)),
  };
}
