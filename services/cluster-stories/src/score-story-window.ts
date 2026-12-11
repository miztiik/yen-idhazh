/** Prepare the editorial text and full-vector score that membership and draw share. */
import { deriveUrlKey } from "@idhazh/common-contracts";
import { buildStoryHubnessTable, type StoryHubnessTable } from "./adjust-story-hubness";
import { ClusterInputError } from "./cluster-errors";
import { instantMicros } from "./cluster-utc";
import { compareHeadlines, storyKey } from "./compare-story-headlines";
import type { StoryKey } from "./compare-story-headlines";
import type { ArticleWindow, Placement, Recipe } from "./declare-cluster-contracts";
import { extractWindowEventAnchors, type EventAnchors } from "./extract-event-anchors";
import { projectStoryScoringArticle } from "./project-story-scoring-article";
import type { RepresentedWindow } from "./represent-articles";
import { clampStoryCosine, storyDot, storyNorm, unitStoryVector } from "./score-story-vectors";
import { containsPublishedAlnum } from "./story-unicode";

type FullVector = { raw: Float64Array; norm: number; unit: Float64Array };
export type StoryScoring = {
  today: Placement[];
  earlier: Placement[];
  byId: ReadonlyMap<string, Placement>;
  earlierIds: ReadonlySet<string>;
  outletById: ReadonlyMap<string, string>;
  urlKeyById: ReadonlyMap<string, string>;
  publishedSecondById: ReadonlyMap<string, number>;
  headlineById: ReadonlyMap<string, StoryKey>;
  vectors: ReadonlyMap<string, FullVector>;
  recipe: Recipe;
};
export type StoryClusterGuards = {
  hubness: StoryHubnessTable;
  anchorsById: ReadonlyMap<string, EventAnchors>;
};
export type StoryPairScore = { cosine: number; score: number; headline: boolean };

export function scoreStoryWindow(request: ArticleWindow, represented: RepresentedWindow, recipe: Recipe): StoryScoring {
  const projected = new Map<string, Placement>();
  const headlines = new Map<string, StoryKey>();
  for (const { day, article } of represented.articles) {
    const placement = { day, article: projectStoryScoringArticle(article) };
    projected.set(article.item_id, placement);
    if (recipe.group_identical_titles) {
      const key = storyKey(placement.article.title);
      if (key) headlines.set(article.item_id, key);
    }
  }

  const vectors = new Map<string, FullVector>();
  let width: number | undefined;
  for (const [id, values] of represented.fullVectors) {
    const article = projected.get(id)?.article;
    if (!article || !containsPublishedAlnum(article.summary)) continue;
    if (!values.length || !values.every(Number.isFinite) || !values.some(value => value !== 0)) {
      throw new ClusterInputError("Full story vectors must be finite and nonzero");
    }
    width ??= values.length;
    if (values.length !== width) throw new ClusterInputError("Full story vectors must share one width");
    const raw = Float64Array.from(values);
    const magnitude = storyNorm(raw);
    const norm = magnitude === 0 ? 1 : magnitude;
    vectors.set(id, { raw, norm, unit: unitStoryVector(raw, norm) });
  }

  const today: Placement[] = [], earlier: Placement[] = [];
  const byId = new Map<string, Placement>();
  const outlets = new Map<string, string>();
  const urlKeys = new Map<string, string>();
  const publishedSeconds = new Map<string, number>();
  for (const [id, placement] of projected) {
    if (!vectors.has(id)) continue;
    (placement.day === request.date ? today : earlier).push(placement);
    byId.set(id, placement);
    outlets.set(id, placement.article.source_name);
    urlKeys.set(id, deriveUrlKey(placement.article.source_url));
    if (placement.article.published_at !== null) {
      publishedSeconds.set(id, Number(instantMicros(placement.article.published_at) / 1_000_000n));
    }
  }
  earlier.sort((left, right) => left.day < right.day ? -1 : left.day > right.day ? 1 : 0);
  return {
    today, earlier, byId, earlierIds: new Set(earlier.map(({ article }) => article.item_id)),
    outletById: outlets, urlKeyById: urlKeys, publishedSecondById: publishedSeconds,
    headlineById: headlines, vectors, recipe,
  };
}

export function scoreStoryPair(leftId: string, rightId: string, scoring: StoryScoring): StoryPairScore | null {
  const left = scoring.vectors.get(leftId), right = scoring.vectors.get(rightId);
  if (!left || !right || scoring.urlKeyById.get(leftId) === scoring.urlKeyById.get(rightId)) return null;
  if (scoring.earlierIds.has(leftId) || scoring.earlierIds.has(rightId)) {
    const one = scoring.publishedSecondById.get(leftId), other = scoring.publishedSecondById.get(rightId);
    if (one === undefined || other === undefined || Math.abs(one - other) / 3600 > scoring.recipe.window_hours) {
      return null;
    }
  }
  const match = compareHeadlines(scoring.headlineById.get(leftId), scoring.headlineById.get(rightId));
  if (match === "clash") return null;
  const angle = storyDot(left.raw, right.raw) / (left.norm * right.norm);
  if (!Number.isFinite(angle)) throw new ClusterInputError("Pair cosine must be finite");
  const cosine = clampStoryCosine(angle);
  const headline = match === "match";
  return { cosine, score: headline ? 1 : scoring.recipe.policy.cosine_weight * cosine, headline };
}

export function prepareStoryClusterGuards(scoring: StoryScoring): StoryClusterGuards {
  const { policy } = scoring.recipe;
  const hubnessItems = [...scoring.vectors.entries()].map(([id, vec]) => ({
    id,
    urlKey: scoring.urlKeyById.get(id)!,
    unit: vec.unit,
  }));
  const hubness = buildStoryHubnessTable(hubnessItems, {
    hubnessK: policy.hubness_k,
    hubnessWeight: policy.hubness_weight,
    cloneCeiling: policy.uncorroborated_merge_ceiling,
  });
  const distinctUrls = new Set(scoring.urlKeyById.values()).size;
  const articles = [...scoring.byId.values()].map(placement => placement.article);
  const anchorsById = extractWindowEventAnchors(articles, distinctUrls);
  return { hubness, anchorsById };
}

export function scoreStoryClusterPair(
  leftId: string,
  rightId: string,
  scoring: StoryScoring,
  hubness: StoryHubnessTable,
): StoryPairScore | null {
  const raw = scoreStoryPair(leftId, rightId, scoring);
  if (raw === null || raw.headline) return raw;
  const adjusted = hubness.scoreCsls(leftId, rightId, raw.cosine);
  return {
    cosine: raw.cosine,
    score: clampStoryCosine(scoring.recipe.policy.cosine_weight * adjusted),
    headline: false,
  };
}
