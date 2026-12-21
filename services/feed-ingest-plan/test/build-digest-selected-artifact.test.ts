/** Does the assembler write the same artifact bytes the persist stage wrote? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import {
  DigestSelectedArticlesArtifactSchema, PLANNER_API_PREFIX, selectedArticleMetadata,
  createCandidateId, deriveUrlKey, readDigestSelection,
} from "@idhazh/common-contracts";
import type { DigestExtraction } from "@idhazh/common-contracts";
import { requestPlannerHttp } from "../scripts/feed-ingest-plan-http-client";
import { stageConfigFingerprint } from "../src/api/operation-context";
import { buildDigestSelectedArtifact } from "../src/build-digest-selected-artifact";
import { source } from "./harvest-recordings";
import { recordedPlan } from "./plan-recordings";
import { createPlanTestServer } from "./plan-test-server";
import { fixtureInput } from "./partition-recordings";
import { deriveDispatchCount } from "../src/partition-article-shards/partition-input";
import { partitionArticles } from "../src/partition-article-shards/shard-packer";
import { countDigestShard } from "../scripts/count-digest-shard";
import { curateArticles } from "../src/curate-article-portfolio/editorial-selection";

const recordFeedResponse = (title: string, link: string, published: string) => ({
  status: 200,
  body: `<rss version="2.0"><channel><title>Fixture</title><item><title>${title}</title><link>${link}</link>`
    + `<pubDate>${published}</pubDate></item></channel></rss>`,
});

test("large selections reach exactly one worker per ID; preflight refuses foreign or unusable work", async () => {
  const input = await fixtureInput({ count: 1 });
  const template = input.screening.admitted[0]!;
  const candidates = Array.from({ length: 100 }, (_, index) => {
    const canonical_url = `https://news.example/selected-${index}`;
    return { ...template, candidate: { ...template.candidate, candidate_id: createCandidateId(),
      canonical_url, url_key: deriveUrlKey(canonical_url) } };
  });
  const content = curateArticles({ articles: candidates,
    batch: { ...input.batch, request: { article_limit: 100 } }, inputs: input.inputs,
    health: new Map(), selectionStartedAt: input.fixture.observed_at }).articles;
  expect(content).toHaveLength(100);
  const config = (await Bun.file(new URL("../../../config/feed-ingest-plan.json", import.meta.url)).json()).partition;
  const dispatchCount = deriveDispatchCount(config, content.length);
  const packed = partitionArticles(content, { strategy: "bin-pack", dispatch_count: dispatchCount });
  const artifact = buildDigestSelectedArtifact({
    header: { run_id: input.fixture.run_id, attempt: 1, date: input.fixture.date, evaluated_at: input.fixture.observed_at },
    content: packed.articles.map(article => ({ ...selectedArticleMetadata(article), article_text: article.article_text })),
    extractions: new Map(content.map(article => [article.url_key, {
      occurrence_id: createCandidateId(), fetched_at: input.fixture.observed_at,
      extractor_version: "recorded", sanitizer_version: "recorded",
    }])),
    tiers: new Map([[template.candidate.feed_id, 1]]), producerSha: "a".repeat(40),
    configSha256: "b".repeat(64), rankOffset: 100,
  });
  expect(readDigestSelection(artifact, dispatchCount).articles).toHaveLength(100);
  expect(new Set(artifact.articles.map(article => article.item_id)).size).toBe(100);
  expect(new Set(artifact.articles.map(article => article.worker_assignment)).size).toBe(dispatchCount);
  const directory = await mkdtemp(join(tmpdir(), "digest-preflight-"));
  const path = join(directory, "selected-articles.json");
  const controls = { date: artifact.date, shard: 0, dispatchCount };
  try {
    await writeFile(path, JSON.stringify(artifact));
    const counts = await Promise.all(Array.from({ length: dispatchCount }, (_, shard) =>
      countDigestShard(path, { ...controls, shard })));
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(100);
    expect(await countDigestShard(path, { ...controls, dispatchCount: dispatchCount + 1, shard: dispatchCount })).toBe(0);
    await expect(countDigestShard(path, { ...controls, date: "2026-01-01" })).rejects.toThrow("UTC day");
    await expect(countDigestShard(path, { ...controls, shard: dispatchCount })).rejects.toThrow();
    for (const patch of [
      { worker_assignment: null }, { worker_assignment: dispatchCount }, { worker_assignment: -1 },
      { article_text: " \n\t" }, { item_id: "a-0000000000" },
    ]) {
      await writeFile(path, JSON.stringify({ ...artifact,
        articles: [{ ...artifact.articles[0]!, ...patch }, ...artifact.articles.slice(1)] }));
      await expect(countDigestShard(path, controls)).rejects.toThrow();
    }
    await writeFile(path, JSON.stringify({ ...artifact, articles: [artifact.articles[0], artifact.articles[0]] }));
    await expect(countDigestShard(path, controls)).rejects.toThrow();
    await writeFile(path, JSON.stringify({ ...artifact, articles: [] }));
    expect(await countDigestShard(path, controls)).toBe(0);
    await rm(path);
    await expect(countDigestShard(path, controls)).rejects.toThrow();
  } finally { await rm(directory, { recursive: true, force: true }); }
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
