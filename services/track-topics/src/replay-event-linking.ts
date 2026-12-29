/** Which events does the story-to-event linker form from story clusters held wholly in memory? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import type { VectorClient } from "./call-vector-api";
import type { AppliedSettings } from "./decide-tree-trial";
import { nameJoinScorer } from "./declare-join-scorer";
import type { Story } from "./declare-topic-contracts";
import { emptyTree, storiesOfEvent } from "./declare-topic-tree";
import { markText } from "./find-story-copy";
import { createJoinEvidence, weighStoryTerms, type TermWeigher } from "./gather-join-evidence";
import { holdRunVectors } from "./hold-run-vectors";
import { nameJoinRule } from "./join-story-cluster";
import { createEditionCheck } from "./keep-editions-apart";
import { linkClusterEvents, type ArrivingStory, type LinkDecision } from "./link-cluster-events";
import { listStoryNames, type NameFacts } from "./list-story-names";
import { measureOwnTauDays } from "./measure-join-tau";
import { documentText } from "./read-story-document";
import { createStoryTextsReader } from "./read-story-texts";
import { weighClusterNameRarity } from "./weigh-shared-entities";

// A replay makes every event itself, so the linker finds them all in memory and there is nothing stored to search.
const NOTHING_STORED: Pick<VectorClient, "search" | "read" | "upsert" | "remove"> = {
  search: async () => [], read: async () => [], upsert: async () => [], remove: async () => {},
};

export type ReplayVectors = { meaning: number[]; topic: number[] };
export type ReplayCluster = { id: string; stories: readonly Story[] };
export type ReplayEvent = {
  event_id: string;
  /** In the order they joined, the founding one first. */
  cluster_ids: string[];
  /** Oldest observed first. */
  story_ids: string[];
  /** The stories that count towards its vectors, copies left out. */
  contributing: string[];
};

const evidenceStory = (story: Story) =>
  ({ id: story.story_id, text: documentText(story), names: listStoryNames(story) });

const fixedRuleOf = ({ events, tree }: Pick<AppliedSettings, "events" | "tree">) => ({
  founder_floor: tree.founder_floor, link_similarity: events.link_similarity,
  anchored_similarity: events.anchored_similarity, anchored_shared: events.anchored_shared,
});

/** The words' weights over many stories at once, for callers that link them in small sets. */
export const weighReplayTerms = (stories: readonly Story[], settings: Pick<AppliedSettings, "topics">) =>
  weighStoryTerms(stories.map(evidenceStory), settings.topics.vectorizer.token_pattern);

/** One night's linking over the clusters, from an empty tree, by the fixed rule or the scorer the settings name. */
export async function replayEventLinking(input: {
  clusters: readonly ReplayCluster[];
  vectorsOf: (storyId: string) => ReplayVectors;
  /** The kept facts of a story, whose names join it as a live run's did; none reads headline and summary alone. */
  factsOf?: ((storyId: string) => NameFacts | undefined) | undefined;
  settings: Pick<AppliedSettings, "events" | "tree" | "topics" | "scorer" | "fact_names">;
  /** How the words weigh; weighed over the replayed stories alone when not given. */
  weigh?: TermWeigher;
  /** The settings whose fixed rule each measured pair records, when they are not the replayed ones. */
  inForce?: Pick<AppliedSettings, "events" | "tree">;
}): Promise<{ events: ReplayEvent[]; decisions: LinkDecision[] }> {
  const { tree: held, topics } = input.settings;
  const { recent_members, retrieval_candidates } = held;
  const rule = { ...fixedRuleOf(input.settings), recent_members };
  const ruleName = nameJoinRule({ ...rule, series: input.settings.events.series });
  const scorer = input.settings.scorer ?? null;
  const arrivals: ArrivingStory[] = input.clusters.flatMap(cluster => cluster.stories.map(story => {
    const text = documentText(story);
    const at = new Date(story.published_at ?? `${story.date}T00:00:00Z`).toISOString();
    return {
      id: story.story_id, cluster_id: cluster.id, created_at: at, published_at: at, day: story.date,
      url_key: deriveUrlKey(story.url), text_sha: markText(text),
      names: listStoryNames(story, input.factsOf?.(story.story_id), input.settings.fact_names),
      title: story.title, text, ...input.vectorsOf(story.story_id),
    };
  }));
  const tree = emptyTree();
  const evidence = createJoinEvidence({
    weigh: input.weigh ?? weighStoryTerms(arrivals, topics.vectorizer.token_pattern),
    rarity: weighClusterNameRarity(arrivals),
    readStoryTexts: createStoryTextsReader(NOTHING_STORED, new Map(arrivals.map(story => [story.id, story.text]))),
  });
  const decisions = await linkClusterEvents({
    tree, vectors: NOTHING_STORED, policy: { ...rule, retrieval_candidates },
    ruleVersion: scorer === null ? ruleName : nameJoinScorer(scorer), fixedRuleVersion: ruleName,
    baseSnapshotId: null, scorer, evidence, tauDays: event => measureOwnTauDays(tree, event, held),
    run: holdRunVectors(NOTHING_STORED), changes: { record: () => {}, changes: () => [] },
    ruleInForce: input.inForce === undefined ? undefined : fixedRuleOf(input.inForce),
    holdsEdition: createEditionCheck({
      rule: input.settings.events.series, tree, stories: input.clusters.flatMap(cluster => cluster.stories),
    }),
  }, arrivals);
  const events = [...tree.events.values()].map(event => {
    const stories = storiesOfEvent(tree, event.id);
    return {
      event_id: event.id,
      cluster_ids: [...event.cluster_ids],
      story_ids: stories.map(story => story.id),
      contributing: stories.filter(story => story.contributes).map(story => story.id),
    };
  });
  return { events, decisions };
}
