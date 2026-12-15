/** Turn complete membership into today's ordered anchors and lead signals. */
import { storyKey } from "./compare-story-headlines";
import type { Article, Cluster, Recipe } from "./declare-cluster-contracts";
import { compareStoryStrength, isLeadBand } from "./order-story-members";
import type { StoryScoring } from "./score-story-window";
import { clampStoryCosine, storyDot, storyNorm, sumStoryFloats, unitStoryVector } from "./score-story-vectors";
import { publishedCasefold, publishedLower, splitPublishedWords } from "./story-unicode";

function todayMemberCosines(
  ids: string[],
  scoring: StoryScoring,
): { meanCosine: number | null; minCosine: number | null; byId: Map<string, number> } {
  const byId = new Map<string, number>();
  if (ids.length < 2) return { meanCosine: null, minCosine: null, byId };
  const units = ids.map(id => scoring.vectors.get(id)!.unit);
  const sum = units[0]!.map((_, column) => sumStoryFloats(units.length, row => units[row]![column]!));
  const norm = storyNorm(sum);
  if (norm <= 0) return { meanCosine: null, minCosine: null, byId };
  const centroid = unitStoryVector(sum, norm);
  const cosines = units.map((unit, idx) => {
    const cos = clampStoryCosine(storyDot(unit, centroid));
    byId.set(ids[idx]!, cos);
    return cos;
  });
  return {
    meanCosine: sumStoryFloats(cosines.length, index => cosines[index]!) / cosines.length,
    minCosine: Math.min(...cosines),
    byId,
  };
}

function medianWordCount(counts: number[]): number {
  counts.sort((left, right) => left - right);
  const middle = Math.floor(counts.length / 2);
  return counts.length % 2 ? counts[middle]! : Math.floor((counts[middle - 1]! + counts[middle]!) / 2);
}

function isHardCommentaryItem(article: Article, policy: Recipe["policy"]): boolean {
  if (article.source_kind != null) {
    const kind = publishedCasefold(article.source_kind);
    if (policy.demoted_anchor_source_kinds.some(entry => publishedCasefold(entry) === kind)) {
      return true;
    }
  }
  const sourceId = publishedCasefold(article.source_id);
  const sourceUrl = publishedCasefold(article.source_url);
  for (const rawPattern of policy.demoted_anchor_source_patterns) {
    const pattern = publishedCasefold(rawPattern);
    if (sourceId.includes(pattern) || sourceUrl.includes(pattern)) return true;
  }
  const foldedTitle = publishedCasefold(article.title).trimStart();
  for (const rawPrefix of policy.demoted_anchor_title_prefixes) {
    const prefix = publishedCasefold(rawPrefix);
    if (foldedTitle.startsWith(prefix)) return true;
  }
  return false;
}

function isDemotedArticleKind(article: Article, demotedSet: ReadonlySet<string>): boolean {
  if (article.article_kind == null) return false;
  return demotedSet.has(publishedCasefold(article.article_kind));
}

export function summarizeStoryClusters(groups: string[][], scoring: StoryScoring): Cluster[] {
  const { policy } = scoring.recipe;
  const demotedArticleKinds = new Set(policy.demoted_anchor_article_kinds.map(publishedCasefold));
  const article = (id: string) => scoring.byId.get(id)!.article;
  const outlet = (id: string) => scoring.outletById.get(id)!;
  const compare = (left: string, right: string) => compareStoryStrength(article(left), article(right));
  const summaries = groups.map(members => {
    const mine = members.filter(id => !scoring.earlierIds.has(id));
    const before = members.filter(id => scoring.earlierIds.has(id)).sort(compare);
    const faithful = new Set<string>();
    const leadEligible = new Set<string>();
    const hardCommentary = new Set<string>();
    for (const id of mine) {
      const held = article(id);
      if (isHardCommentaryItem(held, policy)) hardCommentary.add(id);
      if (!isLeadBand(held.band)) continue;
      const readable = scoring.recipe.group_identical_titles ? scoring.headlineById.has(id) : Boolean(storyKey(held.title));
      if (!readable) continue;
      faithful.add(outlet(id));
      if (!held.truncated && held.time_source === "feed") leadEligible.add(id);
    }

    const { meanCosine, minCosine, byId: memberCosines } = todayMemberCosines(mine, scoring);
    const coreCentral = new Set<string>();
    if (mine.length >= 3 && meanCosine !== null) {
      const centralityFloor = meanCosine - policy.anchor_centrality_floor_delta;
      for (const id of mine) {
        if ((memberCosines.get(id) ?? -1) >= centralityFloor) coreCentral.add(id);
      }
    }

    const effectiveScore = (id: string): number => {
      const held = article(id);
      if (held.rank_score === null) return Number.NEGATIVE_INFINITY;
      const penalty = isDemotedArticleKind(held, demotedArticleKinds) ? policy.anchor_opinion_penalty : 0;
      return held.rank_score - penalty;
    };

    mine.sort((left, right) => {
      const leadDiff = Number(leadEligible.has(right)) - Number(leadEligible.has(left));
      if (leadDiff !== 0) return leadDiff;
      const hardNewsDiff = Number(!hardCommentary.has(right)) - Number(!hardCommentary.has(left));
      if (hardNewsDiff !== 0) return hardNewsDiff;
      if (mine.length >= 3 && coreCentral.size > 0) {
        const centralDiff = Number(coreCentral.has(right)) - Number(coreCentral.has(left));
        if (centralDiff !== 0) return centralDiff;
      }
      const leftArt = article(left);
      const rightArt = article(right);
      if (leftArt.rank_score === null && rightArt.rank_score !== null) return 1;
      if (leftArt.rank_score !== null && rightArt.rank_score === null) return -1;
      const scoreDiff = effectiveScore(right) - effectiveScore(left);
      if (Math.abs(scoreDiff) > 1e-12) return scoreDiff;
      return compare(left, right);
    });

    const unique = new Set(mine.map(id => splitPublishedWords(publishedLower(article(id).summary)).join(" ")));
    const words = mine.map(id => splitPublishedWords(article(id).summary).length);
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
