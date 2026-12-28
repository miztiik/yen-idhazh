/** Does an event already hold another edition of one of a story cluster's recurring series? */
import { areSeriesEditions, readHeadline, type Headline, type SeriesRule } from "./compare-series-headlines";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";

export type HoldsEdition = (storyIds: readonly string[], event: TreeEvent) => Promise<boolean>;

/** The stories that speak for an event: its founding one and its newest contributions. */
export const listSpeakingStories = (event: TreeEvent) =>
  [...new Set([event.founder_story_id, ...event.recent.map(entry => entry.story_id)])];

export function createEditionCheck(input: {
  /** Null keeps nothing apart. */
  rule: SeriesRule | null;
  tree: TopicTree;
  /** Stories whose headlines are at hand, such as a run's window. */
  stories: readonly Pick<Story, "story_id" | "title" | "source_name" | "date">[];
  /** Named published days only, for stories older than those. */
  readDays?: ((days: readonly string[]) => Promise<readonly Story[]>) | undefined;
}): HoldsEdition {
  const { rule, tree, readDays } = input;
  if (rule === null) return async () => false;
  const headlines = new Map<string, Headline>(input.stories.map(story => [story.story_id, readHeadline(story)]));
  const read = new Set<string>();
  const headlinesOf = (ids: readonly string[]) => ids.flatMap(id => headlines.get(id) ?? []);

  return async (storyIds, event) => {
    const speaking = listSpeakingStories(event);
    const days = [...storyIds, ...speaking].flatMap(id => {
      if (headlines.has(id)) return [];
      const day = tree.stories.get(id)?.day ?? (id === event.founder_story_id ? event.founder_day : undefined);
      return day === undefined || read.has(day) ? [] : [day];
    });
    if (readDays !== undefined && days.length > 0) {
      const wanted = [...new Set(days)].sort();
      for (const story of await readDays(wanted)) headlines.set(story.story_id, readHeadline(story));
      for (const day of wanted) read.add(day);
    }
    const held = headlinesOf(speaking);
    return headlinesOf(storyIds).some(story => held.some(other => areSeriesEditions(story, other, rule)));
  };
}
