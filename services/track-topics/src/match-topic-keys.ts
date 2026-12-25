/** Which saved topic does each newly fitted topic continue, judged by the stories both runs held? */
import { createHash } from "node:crypto";
import type { TrackTopicsSettings } from "./declare-topic-settings";

export type TopicMatch = { saved: number; overlap: number };

/** A key for a topic no saved topic explains, made from story ids and never from a model's words. */
export const newTopicKey = (storyIds: readonly string[]) =>
  `t-${createHash("sha256").update([...storyIds].sort().join("\n")).digest("hex").slice(0, 12)}`;

/**
 * One saved topic per fitted topic at most, best overlap first. Overlap is Jaccard over only the stories both runs
 * held, so a window that moved on does not make a steady topic look new.
 */
export function matchTopics(
  fitted: readonly (readonly string[])[],
  saved: readonly (readonly string[])[],
  shared: ReadonlySet<string>,
  policy: Pick<TrackTopicsSettings["cadence"], "match_overlap" | "match_min_shared">,
): (TopicMatch | null)[] {
  const restrict = (ids: readonly string[]) => new Set(ids.filter(id => shared.has(id)));
  const savedSets = saved.map(restrict);
  const pairs = fitted.flatMap((ids, at) => {
    const current = restrict(ids);
    return savedSets.flatMap((before, from) => {
      let common = 0;
      for (const id of current) if (before.has(id)) common++;
      if (common < policy.match_min_shared) return [];
      const overlap = common / (current.size + before.size - common);
      return overlap >= policy.match_overlap ? [{ at, from, overlap }] : [];
    });
  }).sort((a, b) => b.overlap - a.overlap || a.at - b.at || a.from - b.from);
  const matches: (TopicMatch | null)[] = fitted.map(() => null);
  const taken = new Set<number>();
  for (const { at, from, overlap } of pairs) {
    if (matches[at] !== null || taken.has(from)) continue;
    matches[at] = { saved: from, overlap };
    taken.add(from);
  }
  return matches;
}
