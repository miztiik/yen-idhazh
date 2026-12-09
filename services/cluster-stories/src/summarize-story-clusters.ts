/** Turn complete membership into today's ordered anchors and lead signals. */
import { storyKey } from "./compare-story-headlines";
import type { Cluster } from "./declare-cluster-contracts";
import { compareStoryStrength, isLeadBand } from "./order-story-members";
import type { StoryScoring } from "./score-story-window";
import { clampStoryCosine, storyDot, storyNorm, sumStoryFloats, unitStoryVector } from "./score-story-vectors";
import { publishedLower, splitPublishedWords } from "./story-unicode";

function todayCosines(ids: string[], scoring: StoryScoring): [number | null, number | null] {
  if (ids.length < 2) return [null, null];
  const units = ids.map(id => scoring.vectors.get(id)!.unit);
  const sum = units[0]!.map((_, column) => sumStoryFloats(units.length, row => units[row]![column]!));
  const norm = storyNorm(sum);
  if (norm <= 0) return [null, null];
  const centroid = unitStoryVector(sum, norm);
  const cosines = units.map(unit => clampStoryCosine(storyDot(unit, centroid)));
  return [sumStoryFloats(cosines.length, index => cosines[index]!) / cosines.length, Math.min(...cosines)];
}

function medianWordCount(counts: number[]): number {
  counts.sort((left, right) => left - right);
  const middle = Math.floor(counts.length / 2);
  return counts.length % 2 ? counts[middle]! : Math.floor((counts[middle - 1]! + counts[middle]!) / 2);
}

export function summarizeStoryClusters(groups: string[][], scoring: StoryScoring): Cluster[] {
  const article = (id: string) => scoring.byId.get(id)!.article;
  const outlet = (id: string) => scoring.outletById.get(id)!;
  const compare = (left: string, right: string) => compareStoryStrength(article(left), article(right));
  const summaries = groups.map(members => {
    const mine = members.filter(id => !scoring.earlierIds.has(id));
    const before = members.filter(id => scoring.earlierIds.has(id)).sort(compare);
    const faithful = new Set<string>();
    const leadEligible = new Set<string>();
    for (const id of mine) {
      const held = article(id);
      if (!isLeadBand(held.band)) continue;
      const readable = scoring.recipe.group_identical_titles ? scoring.headlineById.has(id) : Boolean(storyKey(held.title));
      if (!readable) continue;
      faithful.add(outlet(id));
      if (!held.truncated && held.time_source === "feed") leadEligible.add(id);
    }
    mine.sort((left, right) => Number(leadEligible.has(right)) - Number(leadEligible.has(left)) || compare(left, right));
    const unique = new Set(mine.map(id => splitPublishedWords(publishedLower(article(id).summary)).join(" ")));
    const words = mine.map(id => splitPublishedWords(article(id).summary).length);
    const [meanCosine, minCosine] = todayCosines(mine, scoring);
    return {
      anchor_item_id: mine[0]!, member_item_ids: mine, full_member_item_ids: [...mine, ...before],
      faithful_outlets_today: faithful.size, total_outlets_today: new Set(mine.map(outlet)).size,
      earlier_outlets_36h: new Set(before.map(outlet)).size,
      centroid_mean_cosine: meanCosine, centroid_min_cosine: minCosine,
      unique_summary_count: unique.size, median_summary_words: medianWordCount(words),
    };
  });
  return summaries.sort((left, right) => compare(left.anchor_item_id, right.anchor_item_id));
}
