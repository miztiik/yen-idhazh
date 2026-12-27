/** What do an event's and its story clusters' vectors become when rebuilt from their member stories? */
import { meanVector } from "./compare-vectors";
import { storiesOfEvent, type TopicTree, type TreeStory } from "./declare-topic-tree";
import { isStoryCopy, type StoryMark } from "./find-story-copy";
import type { RunVectors } from "./hold-run-vectors";
import { addContributions, extendMean, startEventMemory, type Contribution } from "./keep-event-vectors";
import type { ReadTreeVectors, StoryVectors } from "./read-tree-vectors";

function distinctStories(
  stories: readonly TreeStory[], marks: ReadonlyMap<string, StoryMark>, floor: number,
): TreeStory[] {
  const counted: StoryMark[] = [];
  return stories.filter(story => {
    const mark = marks.get(story.id)!;
    if (isStoryCopy(mark, counted, floor)) return false;
    counted.push(mark);
    return true;
  });
}

/**
 * The founder vector stays as it was; `founder: null` embeds the founding story again, after a recipe change.
 * A story with no vector keeps its place in the tree and adds nothing.
 */
export async function rebuildEventVectors(input: {
  tree: TopicTree;
  run: RunVectors;
  eventId: string;
  founder: number[] | null;
  readVectors: ReadTreeVectors;
  recentMembers: number;
  fingerprintFloor: number;
}): Promise<void> {
  const { tree, run, eventId, readVectors } = input;
  const event = tree.events.get(eventId)!;
  const stories = storiesOfEvent(tree, eventId);
  // A founder that left the tree before its event came back is read again from its published day.
  const founderStory = tree.stories.get(event.founder_story_id)
    ?? (event.founder_day === undefined ? undefined : { id: event.founder_story_id, day: event.founder_day });
  const vectors = await readVectors(founderStory === undefined || stories.some(story => story.id === founderStory.id)
    ? stories : [...stories, founderStory]);
  const marks = new Map((await run.marksOf(tree, stories.map(story => story.id)))
    .map((mark, index) => [stories[index]!.id, mark]));
  const known = stories.filter(story => vectors.has(story.id));
  const counted = distinctStories(known, marks, input.fingerprintFloor);
  const counting = new Set(counted.map(story => story.id));
  for (const story of stories) story.contributes = counting.has(story.id);
  // Without a single vector the event keeps the row it has.
  const founder = input.founder ?? vectors.get(event.founder_story_id)?.meaning ?? vectors.get(counted[0]?.id ?? "")?.meaning;
  if (founder === undefined || counted.length === 0) return;
  const contribution = (story: TreeStory): Contribution => {
    const { meaning, topic } = vectors.get(story.id) as StoryVectors;
    return { story_id: story.id, at: story.created_at, names: story.names, meaning, topic };
  };
  run.setEvent(tree, eventId,
    addContributions(startEventMemory(founder), counted.map(contribution), input.recentMembers));
  for (const clusterId of event.cluster_ids) {
    const cluster = tree.clusters.get(clusterId)!;
    const own = distinctStories(known.filter(story => story.cluster_id === clusterId), marks, input.fingerprintFloor);
    cluster.contributions = own.length;
    const meaning = own.length === 0 ? meanVector([founder])
      : extendMean(founder.map(() => 0), 0, own.map(story => vectors.get(story.id)!.meaning));
    run.setCluster(clusterId, { meaning, first_seen_at: cluster.created_at });
  }
}
