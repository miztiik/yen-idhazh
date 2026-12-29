/** Which stories did ranking read, and which of the closest did it leave out? */
import type { CandidateTrace } from "./declare-turn-trace";
import type { GatheredStory } from "./gather-stories";
import { storyKey } from "./rank-candidates";

export interface RankedStory {
  date: string;
  item_id: string;
  title: string;
  source_name: string;
  /** Its place in the search's own order; null for a story from the older background days. */
  found: number | null;
  /** The number of the read story it tells again; null when it tells its own. */
  repeats: number | null;
}

export interface Ranking {
  /** False when the reranker did not run, so the search's order stands. */
  reranked: boolean;
  /** In prompt order: the first is [1]. */
  read: RankedStory[];
  /** The closest stories not read, best first. */
  passed: RankedStory[];
  /** Stories found that are neither read nor listed. */
  others: number;
}

const eventsOf = (story: GatheredStory) => [story.same_story_as ?? story.item_id, story.item_id];

/** `gathered` is the search's order, the window's stories first; `kept` is the prompt's. */
export function summariseRanking(
  gathered: readonly GatheredStory[], kept: readonly GatheredStory[], candidates: readonly CandidateTrace[],
  { windowFrom, listed }: { windowFrom: string | null; listed: number },
): Ranking {
  const scores = new Map(candidates.map(one => [storyKey(one), one.rerank]));
  const describe = (story: GatheredStory): RankedStory => {
    const at = gathered.findIndex(one => storyKey(one) === storyKey(story));
    const told = kept.findIndex(one => storyKey(one) !== storyKey(story)
      && eventsOf(one).some(event => eventsOf(story).includes(event)));
    const { date, item_id, title, source_name } = story;
    return {
      date, item_id, title, source_name,
      found: windowFrom !== null && date < windowFrom ? null : at + 1,
      repeats: told < 0 ? null : told + 1,
    };
  };
  const read = new Set(kept.map(storyKey));
  const score = (story: GatheredStory) => scores.get(storyKey(story)) ?? Number.NEGATIVE_INFINITY;
  const passed = gathered.filter(story => !read.has(storyKey(story))).sort((a, b) => score(b) - score(a))
    .slice(0, listed);
  return {
    reranked: candidates.some(one => one.rerank !== null),
    read: kept.map(describe),
    passed: passed.map(describe),
    others: gathered.length - kept.length - passed.length,
  };
}
