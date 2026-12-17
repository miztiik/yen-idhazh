/** Does the assembler write the same artifact bytes the persist stage wrote? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  DigestSelectedArticlesArtifactSchema, PLANNER_API_PREFIX, selectedArticleMetadata,
} from "@idhazh/common-contracts";
import type { DigestExtraction } from "@idhazh/common-contracts";
import { requestPlannerHttp } from "../scripts/feed-ingest-plan-http-client";
import { stageConfigFingerprint } from "../src/api/operation-context";
import { buildDigestSelectedArtifact } from "../src/build-digest-selected-artifact";
import { source } from "./harvest-recordings";
import { recordedPlan } from "./plan-recordings";
import { createPlanTestServer } from "./plan-test-server";

const recordFeedResponse = (title: string, link: string, published: string) => ({
  status: 200,
  body: `<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>${link}</link>`
    + `<pubDate>${published}</pubDate></item></channel></rss>`,
});

test("the persist stage writes the assembler's bytes for the selection it persisted", async () => {
  const f = await recordedPlan([
    source({ tier: 3 }),
    source({ id: "second-news", url: "https://atom.example/feed.xml", tier: 1 }),
  ]);
  f.transport.recordings.responses["https://news.example/feed.xml"] = [
    recordFeedResponse("Science story", "https://news.example/story/?edition=other", "Wed, 21 Oct 2026 09:15:00 GMT")];
  f.transport.recordings.responses["https://atom.example/feed.xml"] = [
    recordFeedResponse("Second story", "https://atom.example/entry", "Wed, 21 Oct 2026 03:15:00 GMT")];
  const listener = createPlanTestServer(f.inputs, f.runtime);
  try {
    const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX, f.inputs,
      { article_limit: 2, persist_article_text: true }, f.directory);
    expect(result.summary.selected_count).toBe(2);
    const written = await Bun.file(join(f.directory, result.outputs.selected_articles_artifact!)).text();
    const artifact = DigestSelectedArticlesArtifactSchema.parse(JSON.parse(written));
    expect(artifact.articles.map(article => [article.feed_id, article.tier]).sort())
      .toEqual([["recorded-news", 3], ["second-news", 1]]);
    expect(artifact).toMatchObject({
      run_id: result.summary.run_id, attempt: result.summary.attempt,
      producer_sha: f.runtime.git_sha, config_sha256: stageConfigFingerprint(f.inputs, f.runtime),
      rank_offset: f.inputs.harvest.config.curate_articles.substance.headline_hype_penalty,
    });
    const rebuilt = buildDigestSelectedArtifact({
      header: { run_id: artifact.run_id, attempt: artifact.attempt, date: artifact.date, evaluated_at: artifact.evaluated_at },
      content: artifact.articles.map(article => ({ ...selectedArticleMetadata(article), article_text: article.article_text })),
      extractions: new Map<string, DigestExtraction>(artifact.articles.map(article => [article.url_key, {
        occurrence_id: article.occurrence_id, fetched_at: article.fetched_at,
        extractor_version: article.extractor_version, sanitizer_version: article.sanitizer_version,
      }])),
      tiers: new Map<string, number>(artifact.articles.map(article => [article.feed_id, article.tier])),
      configSha256: artifact.config_sha256, producerSha: artifact.producer_sha, rankOffset: artifact.rank_offset,
    });
    expect(JSON.stringify(rebuilt)).toBe(written);
  } finally { await listener.close(); await f.close(); }
});
