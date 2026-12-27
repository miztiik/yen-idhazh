/** What does one run's window of stories add to, move in or change of the loaded topic tree? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import type { GraphAlias } from "@idhazh/store-graph/contracts";
import { idOfUnplacedCluster } from "./allocate-tree-ids";
import { applyClusterMoves, mergeEmptiedEvents } from "./apply-cluster-moves";
import { documentText } from "./read-story-document";
import type { GraphClient } from "./call-graph-api";
import type { VectorClient } from "./call-vector-api";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import type { TopicTree, TreeStory } from "./declare-topic-tree";
import { nameJoinScorer, type JoinScorer } from "./declare-join-scorer";
import { keepStoredFacts, type StoredStoryFacts } from "./declare-stored-facts";
import { StoryRowSchema } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";
import { markText } from "./find-story-copy";
import { createJoinEvidence, weighStoryTerms } from "./gather-join-evidence";
import { holdRunVectors, type RunVectors } from "./hold-run-vectors";
import { nameJoinRule } from "./join-story-cluster";
import { keepsName } from "./keep-node-name";
import { linkClusterEvents, type ArrivingStory, type LinkDecision } from "./link-cluster-events";
import { listStoryNames } from "./list-story-names";
import { measureJoinTauDays } from "./measure-join-tau";
import { createTreeVectorReader, type Encode } from "./read-tree-vectors";
import { createStoryNotesReader, type ReadStoryNotes } from "./read-story-notes";
import { rebuildEventVectors } from "./rebuild-event-vectors";
import { createChangeLog, type ChangeLog } from "./record-graph-changes";
import type { ClusterMembership } from "./resolve-cluster-membership";
import { weighClusterNameRarity } from "./weigh-shared-entities";

export type GrowthInput = {
  tree: TopicTree;
  stories: readonly Story[];
  membership: ClusterMembership;
  /** Story ID -> facts from artifacts this run folds in. */
  facts: ReadonlyMap<string, StoredStoryFacts>;
  /** Facts read back from the stored weeks before a recipe change replaced them. */
  storedFacts: ReadonlyMap<string, StoredStoryFacts>;
  recipeChanged: boolean;
  graph: Pick<GraphClient, "resolveIds">;
  vectors: VectorClient;
  encode: Encode;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  prefixes: { event: string; topic: string };
  settings: {
    events: TrackTopicsSettings["events"]; tree: TreeSettings; labelReuseOverlap: number;
    /** The topic vectorizer's word pattern, which the join evidence splits text by. */
    tokenPattern: string;
    /** The join scorer in force; null joins by the fixed rule. */
    scorer: JoinScorer | null;
  };
  baseSnapshotId: string | null;
  now: string;
};

export type Growth = {
  run: RunVectors;
  changes: ChangeLog;
  /** Each story's text and facts, as the run or the kept weeks hold them. */
  notes: ReadStoryNotes;
  /** Story cluster aliases before event aliases, so no alias finds members left. */
  aliases: GraphAlias[];
  decisions: LinkDecision[];
  /** Window stories the encoder skipped, which stay outside the tree. */
  unresolved: number;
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

/** Facts that arrive after a story was placed rename its names, and join its row. */
async function foldLateFacts(input: GrowthInput, published: ReadonlyMap<string, Story>): Promise<void> {
  const { tree, facts, vectors } = input;
  const late = [...facts.keys()].filter(id => tree.stories.has(id) && published.has(id)).sort();
  if (late.length === 0) return;
  for (const id of late) {
    const story = tree.stories.get(id)!;
    story.names = listStoryNames(published.get(id)!, facts.get(id)!, input.settings.tree.name_labels);
    const event = tree.events.get(tree.clusters.get(story.cluster_id)!.event_id)!;
    event.recent = event.recent.map(entry => entry.story_id === id ? { ...entry, names: story.names } : entry);
  }
  const rows = (await vectors.read("stories", late)).map(row => {
    const { revision: _revision, ...held } = StoryRowSchema.parse(row);
    return { ...held, facts: keepStoredFacts(facts.get(held.story_id)!) };
  });
  await storeStories(vectors, rows);
}

function renameMovedEvents(tree: TopicTree, changes: ChangeLog, events: Iterable<string>, overlap: number): void {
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
    fingerprint_match_floor: settings.tree.fingerprint_match_floor,
  };
  const ruleVersion = settings.scorer !== null ? nameJoinScorer(settings.scorer) : nameJoinRule({
    founder_floor: policy.founder_floor, link_similarity: policy.link_similarity,
    anchored_similarity: policy.anchored_similarity, anchored_shared: policy.anchored_shared,
    recent_members: policy.recent_members,
  });
  const changes = createChangeLog({ baseSnapshotId: input.baseSnapshotId, decidedAt: input.now, ruleVersion });
  const published = new Map(input.stories.map(story => [story.story_id, story]));
  const fresh = input.stories.filter(story => !tree.stories.has(story.story_id));
  const destinations = await clusterDestinations(input, fresh);

  const texts = fresh.map(story => documentText(story));
  const meanings = await input.encode(texts.map(text => input.prefixes.event + text));
  const topicVectors = await input.encode(texts.map(text => input.prefixes.topic + text));
  const arrivals: ArrivingStory[] = [];
  const rows: object[] = [];
  fresh.forEach((story, index) => {
    const [meaning, topic] = [meanings[index], topicVectors[index]];
    if (!meaning || !topic) return;
    const facts = input.facts.get(story.story_id) ?? input.storedFacts.get(story.story_id) ?? null;
    const key = deriveUrlKey(story.url);
    const text = texts[index]!;
    const created_at = input.membership.acceptedAt.get(key) ?? instantOf(story.published_at, story.date);
    const text_sha = markText(text);
    arrivals.push({
      id: story.story_id, cluster_id: destinations.get(story.story_id)!, created_at,
      published_at: instantOf(story.published_at, story.date), day: story.date, url_key: key, text_sha,
      names: listStoryNames(story, facts, settings.tree.name_labels), title: story.title, text, meaning, topic,
      mark: {
        text_sha, fingerprint: facts?.text_fingerprint ?? null,
        fingerprint_complete: facts?.fingerprint_complete ?? false,
      },
    });
    rows.push({
      story_id: story.story_id, text, meaning, facts: facts === null ? null : keepStoredFacts(facts),
      observed_at: created_at,
    });
  });
  // Stored before linking, so this run's own stories are searched too.
  await storeStories(vectors, rows);

  const run = holdRunVectors(vectors, new Map(arrivals.map(story => [story.id, story.mark])));
  const readVectors = createTreeVectorReader({
    vectors, readDays: input.readDays, encode: input.encode, prefixes: input.prefixes, reuseStored: !recipeChanged,
  });
  const rebuild = (eventId: string, founder: number[] | null) => rebuildEventVectors({
    tree, run, eventId, founder, readVectors, recentMembers: settings.tree.recent_members,
    fingerprintFloor: settings.tree.fingerprint_match_floor,
  });

  if (recipeChanged) {
    const held = [...tree.stories.values()];
    const embedded = await readVectors(held);
    await storeStories(vectors, held.flatMap((story: TreeStory) => {
      const found = embedded.get(story.id);
      const facts = input.facts.get(story.id) ?? input.storedFacts.get(story.id);
      return found === undefined ? [] : [{
        story_id: story.id, text: found.text, meaning: found.meaning,
        facts: facts === undefined ? null : keepStoredFacts(facts), observed_at: story.created_at,
      }];
    }));
    for (const id of [...tree.events.keys()].sort()) await rebuild(id, null);
  }
  await foldLateFacts(input, published);

  const moving = new Map([...destinations]
    .filter(([story, cluster]) => tree.stories.has(story) && tree.stories.get(story)!.cluster_id !== cluster));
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
  const arriving = [...arrivals, ...moves.arrivals];
  const factsOf = (id: string) => input.facts.get(id) ?? input.storedFacts.get(id);
  const notes = createStoryNotesReader(vectors, new Map(arrivals.map(story => {
    const facts = factsOf(story.id);
    return [story.id, { text: story.text, facts: facts === undefined ? null : keepStoredFacts(facts) }];
  })));
  const evidence = createJoinEvidence({
    weigh: weighStoryTerms([...[...tree.stories.values()].flatMap(story => {
      const found = published.get(story.id);
      return found === undefined ? [] : [{ id: story.id, text: documentText(found), names: story.names }];
    }), ...arriving], settings.tokenPattern),
    rarity: weighClusterNameRarity([...tree.stories.values(), ...arriving]),
    notes,
  });
  const decisions = await linkClusterEvents({
    tree, vectors, run, changes, policy, ruleVersion, baseSnapshotId: input.baseSnapshotId, scorer: settings.scorer,
    evidence, tauDays: id => measureJoinTauDays(tree, id),
  }, arriving);
  renameMovedEvents(tree, changes, moves.touched, settings.labelReuseOverlap);

  return {
    run, changes, notes, aliases: [...moves.aliases, ...eventAliases], decisions, unresolved: fresh.length - rows.length,
  };
}
