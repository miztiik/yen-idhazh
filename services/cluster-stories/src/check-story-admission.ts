/** Which today articles qualify as fresh canonical-URL admissions at the trusted cutoff? */
import { deriveUrlKey } from "@idhazh/common-contracts";
import { hoursToMicros, instantMicros } from "./cluster-utc";
import { Article } from "./declare-cluster-contracts";
import type { AssembleStoryItem, Recipe, Settings, Skip } from "./declare-cluster-contracts";
import { compareIdentities } from "./declare-cluster-identity";
import type { ActiveCluster } from "./declare-cluster-identity";
import { articleSkip } from "./represent-articles";

export function toWindowArticle(item: AssembleStoryItem): Article {
  return Article.parse({
    item_id: item.item_id,
    vertical: item.vertical,
    source_url: item.source_url,
    source_id: item.source_id,
    source_name: item.source_name,
    title: item.title,
    summary: item.summary,
    published_at: item.published_at,
    time_source: item.time_source,
    band: item.band,
    truncated: item.truncated,
    rank_score: item.rank_score,
    introduced_by_run: item.introduced_by_run,
    carried_by: item.carried_by !== null && item.carried_by >= 1 ? item.carried_by : 1,
    ...(item.article_kind === undefined ? {} : { article_kind: item.article_kind }),
    ...(item.source_kind === undefined ? {} : { source_kind: item.source_kind }),
  });
}

export function checkArticleAdmission(
  article: Article,
  cutoff: bigint,
  since: bigint,
  maxChars: number,
  allowUndated = false,
): Skip | undefined {
  return articleSkip(article, cutoff, since, maxChars, allowUndated);
}

export function admitFreshReportKeys(input: {
  maySettle: boolean;
  items: readonly AssembleStoryItem[];
  freshItemIds: ReadonlySet<string>;
  priorKeys: ReadonlySet<string>;
  activeClusters: readonly ActiveCluster[];
  cutoff: string;
  recipe: Recipe;
  settings: Settings;
}): string[] {
  if (!input.maySettle) return [];
  const activeKeys = new Set(
    input.activeClusters.flatMap(cluster => cluster.keys.map(key => key.canonical_key)),
  );
  const cutoffMicros = instantMicros(input.cutoff);
  const sinceMicros = cutoffMicros - hoursToMicros(input.recipe.window_hours);
  const admitted = new Set<string>();
  for (const item of input.items) {
    if (!input.freshItemIds.has(item.item_id)) continue;
    const article = toWindowArticle(item);
    if (checkArticleAdmission(
      article,
      cutoffMicros,
      sinceMicros,
      input.settings.max_article_chars,
      input.recipe.allow_undated_same_day,
    ) !== undefined) {
      continue;
    }
    const key = deriveUrlKey(article.source_url);
    if (!input.priorKeys.has(key) && !activeKeys.has(key)) admitted.add(key);
  }
  return [...admitted].sort(compareIdentities);
}
