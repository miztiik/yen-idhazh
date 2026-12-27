/** Which section and tags did a worker file one article under? */
import type { Article } from "./schemas/article.schema";

/** Null means no worker labelled the article; an empty list means it was labelled and earned none. */
export function readArticleLabels(article: Article): { section_ids: string[] | null; tags: string[] | null } {
  if (!("section_id" in article)) return { section_ids: null, tags: null };
  return { section_ids: article.section_id === null ? [] : [article.section_id], tags: article.tags };
}
