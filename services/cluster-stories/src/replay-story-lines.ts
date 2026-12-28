/** Which judged pairs would share a story, and how many items would fold, at each fold line on one finished day? */
import { buildLineRecipe } from "./build-line-recipe";
import { clusterStoryMembers } from "./cluster-story-members";
import type { ArticleWindow } from "./declare-cluster-contracts";
import type { Recipe } from "./declare-cluster-settings";
import {
  LINE_REPLAY_ARMS, LINE_REPLAY_VERSION, LineReplayDay,
  type JudgedDay, type LineReplaySettings,
} from "./declare-line-replay";
import type { RepresentedWindow } from "./represent-articles";
import {
  prepareStoryClusterGuards, scoreStoryClusterPair, scoreStoryPair, scoreStoryWindow,
  type StoryScoring,
} from "./score-story-window";

const compareText = (left: string, right: string) => left < right ? -1 : left > right ? 1 : 0;

/** The items a judged pair names, chosen as the draw chooses them: most of today's items first, then item id. */
function findJudgedItems(
  leftKey: string, rightKey: string, scoring: StoryScoring, idsByKey: ReadonlyMap<string, readonly string[]>,
) {
  const own = (pair: readonly [string, string]) => pair.filter(id => !scoring.earlierIds.has(id)).length;
  const candidates = (idsByKey.get(leftKey) ?? [])
    .flatMap(left => (idsByKey.get(rightKey) ?? []).map(right =>
      left < right ? [left, right] as const : [right, left] as const))
    .filter(pair => own(pair) > 0)
    .sort((a, b) => own(b) - own(a) || compareText(a[0], b[0]) || compareText(a[1], b[1]));
  for (const [one, other] of candidates) {
    const terms = scoreStoryPair(one, other, scoring);
    if (terms !== null) return { one, other, terms };
  }
}

export function replayStoryLines(input: {
  window: ArticleWindow;
  represented: RepresentedWindow;
  recipe: Recipe;
  judged: JudgedDay;
  settings: Pick<LineReplaySettings, "line_values" | "similarity_tolerance" | "max_differing_share">;
}) {
  const { window, represented, recipe, judged, settings } = input;
  if (judged.date !== window.date) throw new Error("Judged pairs belong to another day");
  const scoring = scoreStoryWindow(window, represented, recipe);
  const { hubness } = prepareStoryClusterGuards(scoring);
  const idsByKey = new Map<string, string[]>();
  for (const [id, key] of scoring.urlKeyById) idsByKey.set(key, [...idsByKey.get(key) ?? [], id]);

  const unresolved: string[] = [];
  let differing = 0, largestDifference = 0;
  const located = judged.pairs.flatMap(pair => {
    const items = findJudgedItems(pair.left_url_key, pair.right_url_key, scoring, idsByKey);
    if (items === undefined) {
      unresolved.push(pair.pair_key);
      return [];
    }
    const difference = Math.abs(items.terms.cosine - pair.cosine);
    largestDifference = Math.max(largestDifference, difference);
    if (difference > settings.similarity_tolerance) differing++;
    const rescaled = scoreStoryClusterPair(items.one, items.other, scoring, hubness)!;
    return [{ pair, items, rescaled, together: { rules: [] as boolean[], one_line: [] as boolean[] } }];
  });
  // A pair that can no longer be scored cannot be checked, so it counts as differing.
  differing += unresolved.length;

  const folded = { rules: [] as number[], one_line: [] as number[] };
  for (const arm of LINE_REPLAY_ARMS) {
    for (const line of settings.line_values) {
      const variant = scoreStoryWindow(window, represented, buildLineRecipe(recipe, arm, line));
      const groups = clusterStoryMembers(variant, represented.titleVectors, Number.POSITIVE_INFINITY);
      const groupOf = new Map(groups.flatMap((members, index) => members.map(id => [id, index] as const)));
      folded[arm].push(groups.reduce(
        (sum, members) => sum + members.filter(id => !variant.earlierIds.has(id)).length - 1, 0));
      for (const { items, together } of located) {
        const group = groupOf.get(items.one);
        together[arm].push(group !== undefined && group === groupOf.get(items.other));
      }
    }
  }

  const day = LineReplayDay.parse({
    version: LINE_REPLAY_VERSION,
    date: judged.date,
    trusted: differing <= settings.max_differing_share * judged.pairs.length,
    line_values: settings.line_values,
    pairs: located.map(({ pair, items, rescaled, together }) => ({
      pair_key: pair.pair_key, left_url_key: pair.left_url_key, right_url_key: pair.right_url_key,
      cosine: items.terms.cosine, rescaled_score: rescaled.score, headline: rescaled.headline,
      judged: pair.judged, together,
    })),
    folded_items: folded,
  });
  return { day, differing, unresolved, largestDifference };
}
