/** Does an event already hold another edition of one of the recurring series arriving stories belong to? */
import { areSeriesEditions, readHeadline, type Headline, type SeriesRule } from "./compare-series-headlines";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree, TreeEvent } from "./declare-topic-tree";

/** The arriving stories are a story cluster's ids, or another event whose speaking stories are compared. */
export type HoldsEdition = (arriving: readonly string[] | TreeEvent, event: TreeEvent) => Promise<boolean>;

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
  const dayOf = (id: string) => tree.stories.get(id)?.day;
  /** An event speaks by its founding story and its newest contributions; the founder may have left the tree. */
  const speaking = (event: TreeEvent) =>
    [...new Set([event.founder_story_id, ...event.recent.map(entry => entry.story_id)])]
      .map(id => ({ id, day: dayOf(id) ?? (id === event.founder_story_id ? event.founder_day : undefined) }));

  return async (arriving, event) => {
    const [theirs, held] = [
      "founder_story_id" in arriving ? speaking(arriving) : arriving.map(id => ({ id, day: dayOf(id) })),
      speaking(event),
    ];
    const days = [...theirs, ...held].flatMap(({ id, day }) =>
      headlines.has(id) || day === undefined || read.has(day) ? [] : [day]);
    if (readDays !== undefined && days.length > 0) {
      const wanted = [...new Set(days)].sort();
      for (const story of await readDays(wanted)) headlines.set(story.story_id, readHeadline(story));
      for (const day of wanted) read.add(day);
    }
    const others = headlinesOf(held.map(one => one.id));
    return headlinesOf(theirs.map(one => one.id))
      .some(story => others.some(other => areSeriesEditions(story, other, rule)));
  };
}
