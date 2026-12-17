/** Assemble the digest's selected-articles artifact from one run's selected content, extraction evidence and feed tiers. */
import { DIGEST_SELECTED_ARTICLES_VERSION, DigestSelectedArticlesArtifactSchema, deriveDigestItemId } from "@idhazh/common-contracts";
import type { DigestExtraction, DigestSelectedArticlesArtifact, SelectedArtifactArticle, SelectedArticlesArtifact } from "@idhazh/common-contracts";

// An article with no extraction or no tier leaves that field undefined, and the schema refuses the artifact.
export function buildDigestSelectedArtifact(input: {
  header: Pick<SelectedArticlesArtifact, "run_id" | "attempt" | "date" | "evaluated_at">;
  content: readonly SelectedArtifactArticle[];
  extractions: ReadonlyMap<string, DigestExtraction>;
  tiers: ReadonlyMap<string, number>;
  configSha256: string;
  producerSha: string;
  rankOffset: number;
}): DigestSelectedArticlesArtifact {
  const { header, content, extractions, tiers } = input;
  return DigestSelectedArticlesArtifactSchema.parse({
    ...header, schema_version: DIGEST_SELECTED_ARTICLES_VERSION,
    producer_sha: input.producerSha, config_sha256: input.configSha256, rank_offset: input.rankOffset,
    articles: content.map(article => ({
      ...article, ...extractions.get(article.url_key),
      tier: tiers.get(article.feed_id), item_id: deriveDigestItemId(article.url_key),
    })),
  });
}
