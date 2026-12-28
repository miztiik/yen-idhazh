/** How likely does the join scorer in force say two story clusters of the compared events report one happening? */
import type { VectorClient } from "./call-vector-api";
import { cosine } from "./compare-vectors";
import type { JoinScorer } from "./declare-join-scorer";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { byObservation, type TopicTree } from "./declare-topic-tree";
import type { TreeSettings } from "./declare-tree-settings";
import { centre, type ClusterPoint, type EventPoints, type JoinScore } from "./find-event-revisions";
import { createJoinEvidence, weighStoryTerms } from "./gather-join-evidence";
import { measureEventActivity } from "./measure-event-activity";
import { measureJoinFeatures, type ArrivingSide, type EventSide } from "./measure-join-features";
import { documentText } from "./read-story-document";
import { createStoryTextsReader } from "./read-story-texts";
import { scoreEventJoin } from "./score-event-join";
import { weighClusterNameRarity, type NameRarity } from "./weigh-shared-entities";

// The linker weighs the best other candidate, and a pair excludes at most its own two events.
const KEPT_RUNNERS = 3;

type Side = { eventId: string; arriving: ArrivingSide; event: EventSide; runners: [string, number][] };

export type PairScoringInput = {
  tree: TopicTree;
  vectors: Pick<VectorClient, "read">;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  window: { from: string; to: string };
  scorer: JoinScorer;
  settings: { tree: TreeSettings; vectorizer: Pick<TrackTopicsSettings["topics"]["vectorizer"], "token_pattern"> };
  now: string;
};

/**
 * The scorer measures a story cluster against an event, so each pair is measured as the linker would: the later cluster
 * arrives, the earlier one stands as an event of its own, and the closest other compared event is the runner-up.
 */
export async function scoreClusterPairs(
  input: PairScoringInput, events: ReadonlyMap<string, EventPoints>, grouped: ReadonlySet<string>,
): Promise<JoinScore> {
  const { tree, scorer, settings } = input;
  const days = [...new Set([...tree.stories.values()].map(story => story.day))]
    .filter(day => day >= input.window.from && day <= input.window.to).sort();
  const published = new Map((await input.readDays(days)).map(story => [story.story_id, documentText(story)]));
  const readStoryTexts = createStoryTextsReader(input.vectors, published);
  // Every pair weighs its names again, and a common name is weighed over every cluster that uses it.
  const weigh = weighClusterNameRarity(tree.stories.values());
  const weighed = new Map<string, number>();
  const rarity: NameRarity = name => {
    const key = name.join("\n");
    let value = weighed.get(key);
    if (value === undefined) weighed.set(key, value = weigh(name));
    return value;
  };
  const evidence = createJoinEvidence({
    weigh: weighStoryTerms([...tree.stories.values()].flatMap(story => {
      const text = published.get(story.id);
      return text === undefined ? [] : [{ id: story.id, text, names: story.names }];
    }), settings.vectorizer.token_pattern),
    rarity,
    readStoryTexts,
  });
  const rhythm = measureEventActivity(tree, Date.parse(input.now), settings.tree);
  const centres = [...events.values()].map(event => [event.id, centre(event.clusters)] as const);

  const sides = new Map<string, Side>();
  for (const eventId of [...grouped].sort()) {
    for (const point of events.get(eventId)!.clusters) {
      const cluster = tree.clusters.get(point.id)!;
      const stories = [...cluster.story_ids].map(id => tree.stories.get(id)!).sort(byObservation);
      const texts = await readStoryTexts(stories.map(story => story.id));
      const names = new Map<string, number>();
      for (const story of stories) for (const [name] of story.names) names.set(name!, (names.get(name!) ?? 0) + 1);
      const recent = stories.filter(story => story.contributes).slice(-settings.tree.recent_members)
        .map(story => ({ story_id: story.id, at: story.created_at, names: story.names }));
      sides.set(point.id, {
        eventId,
        arriving: evidence.ofCluster(
          stories.map(story => ({ id: story.id, text: texts.get(story.id) ?? "", names: story.names })),
          point.meaning, Math.min(...stories.map(story => Date.parse(story.published_at))),
        ),
        event: await evidence.ofEvent(
          { founder_story_id: stories[0]!.id, recent, names: [...names], last_report_at: cluster.last_report_at },
          { sum: point.meaning.map(value => value * point.contributions), count: point.contributions },
          rhythm.get(eventId)!.tau_days,
        ),
        runners: centres.map(([id, vector]): [string, number] => [id, cosine(point.meaning, vector)])
          .sort((a, b) => b[1] - a[1]).slice(0, KEPT_RUNNERS),
      });
    }
  }

  const later = (a: ClusterPoint, b: ClusterPoint) =>
    (a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) > 0 ? [a, b] as const : [b, a] as const;
  return {
    cut: scorer.cut,
    of: (a, b) => {
      const [arriving, earlier] = later(a, b);
      const from = sides.get(arriving.id)!;
      const to = sides.get(earlier.id)!;
      const similarity = cosine(arriving.meaning, earlier.meaning);
      const runnerUp = from.runners.find(([id]) => id !== from.eventId && id !== to.eventId)?.[1] ?? 0;
      return scoreEventJoin(scorer, measureJoinFeatures({
        score: { founder_similarity: similarity, similarity }, runnerUp: Math.max(0, runnerUp),
        cluster: from.arriving, event: to.event, rarity: evidence.rarity,
      }));
    },
  };
}
