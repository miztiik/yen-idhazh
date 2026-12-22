/** Does the planner turn the pages a test names into the selection a digest worker accepts, with its own checks in force? */
import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DigestSelectedArticlesArtifactSchema, deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { describeFailure, planGivenPages, runPlanGivenPages } from "../scripts/plan-given-pages";
import { countWords } from "../src/count-article-words";
import { GivenPagesRequestSchema } from "../src/declare-given-pages-request";
import { EXTRACTOR_VERSION, SANITIZER_FINGERPRINT } from "../src/harvest-feeds/extraction-provenance";
import { RecordedTransport, inputs, readRecordings, source } from "./harvest-recordings";
import type { RecordedResponse } from "./harvest-recordings";

const COMMIT = "a".repeat(40);
const clock = () => new Date("2026-12-17T10:00:00.000Z");
const feeds = [
  source({ id: "recorded-news", tier: 2, weight: 0.8, publisher_id: "recorded-publisher" }),
  source({ id: "second-news", url: "https://atom.example/feed.xml", tier: 1, weight: 0.5 }),
  source({ id: "drafted-news", url: "https://draft.example/feed.xml", status: "draft" }),
];
const publishers = [{ id: "recorded-publisher", display_name: "Recorded publisher" }];
const READABLE = "https://news.example/story/";

const named = (feed_id: string, url: string, title = "A given headline") => ({ feed_id, url, title });
const given = (pages: ReturnType<typeof named>[], shard_count = 2) =>
  GivenPagesRequestSchema.parse({ execution: 7001, commit: COMMIT, shard_count, pages });
const loadHarvest = (overrides: Parameters<typeof inputs>[1] = {}) => inputs(feeds, { publishers, ...overrides });

async function recordedTransport(extra: Record<string, RecordedResponse[]> = {}) {
  const recordings = await readRecordings();
  Object.assign(recordings.responses, extra);
  return new RecordedTransport(recordings);
}

async function refusal(run: Promise<unknown>): Promise<string> {
  try { await run; }
  catch (error) {
    if (error instanceof Error) return error.message;
    throw error;
  }
  throw new Error("The run was expected to fail");
}

test("three given pages over two shards make the unranked selection a digest worker accepts", async () => {
  const harvest = await loadHarvest();
  const transport = await recordedTransport();
  const urls = [READABLE, "https://atom.example/entry", "https://news.example/second"] as const;
  const planned = await planGivenPages(given([
    named("recorded-news", urls[0], "First headline"), named("second-news", urls[1], "Second headline"),
    named("recorded-news", urls[2], "Third headline"),
  ]), harvest, { boundary: { transport }, clock, attempt: 2 });
  const artifact = DigestSelectedArticlesArtifactSchema.parse(JSON.parse(JSON.stringify(planned)));
  expect(artifact).toMatchObject({
    run_id: "2026-12-17-7001", attempt: 2, date: "2026-12-17", evaluated_at: "2026-12-17T10:00:00Z",
    producer_sha: COMMIT, config_sha256: harvest.config_sha256, rank_offset: 0,
  });
  expect(artifact.articles.map(article => [article.title, article.canonical_url, article.worker_assignment, article.editorial_rank]))
    .toEqual([["First headline", urls[0], 0, 1], ["Second headline", urls[1], 1, 2], ["Third headline", urls[2], 0, 3]]);
  expect(artifact.articles.map(article => [article.tier, article.weight, article.publisher_id]))
    .toEqual([[2, 0.8, "recorded-publisher"], [1, 0.5, null], [2, 0.8, "recorded-publisher"]]);
  for (const article of artifact.articles) {
    expect(article.item_id).toBe(deriveDigestItemId(deriveUrlKey(article.canonical_url)));
    expect(article.word_count).toBe(countWords(article.article_text));
    expect(article.substance_word_count).toBe(article.word_count);
    expect(article.ratings).toMatchObject({ base_article_score: 0, marginal_score: 0, recency_score: 0, feed_authority_score: 0 });
    expect(article.ratings.adjustments).toHaveLength(5);
    expect(article.ratings.adjustments.every(adjustment => adjustment.value === 0)).toBe(true);
    expect(article).toMatchObject({
      timing_basis: "unavailable", timing_at: null, age_hours: null, published_at_source: "selection",
      published_at: "2026-12-17T10:00:00Z", freshness_cutoff_at: "2026-12-17T10:00:00Z",
      fetched_at: "2026-12-17T10:00:00Z", extractor_version: EXTRACTOR_VERSION, sanitizer_version: SANITIZER_FINGERPRINT,
    });
    // The sanitiser is the planner's: the recorded page carries control tokens and an exfiltration address.
    expect(article.article_text).not.toContain("im_start");
    expect(article.article_text).not.toContain("exfil.example");
  }
  expect(transport.requests.map(request => request.url.href)).toEqual([...urls]);
});

test("a page the planner cannot use fails the run naming its address and cause, never the host's text", async () => {
  const harvest = await loadHarvest();
  const shortArticle = "<html><body><article><p>The city council approved the new transit budget on Tuesday evening after a long debate. "
    + "Residents had asked for more frequent buses on the northern routes this year. "
    + "The mayor said the first changes would start next spring.</p></article></body></html>";
  const transport = await recordedTransport({
    "https://news.example/withdrawn": [{ status: 410, body: "TEXT-THE-HOST-WROTE" }],
    "https://news.example/too-short": [{ status: 200, body: shortArticle }],
  });
  const refused = [
    ["https://news.example/withdrawn", "fetch failed: http 410"],
    ["https://news.example/rootless", "extraction failed: missing-document-root"],
    ["https://news.example/empty-body", "no usable text"],
    ["https://news.example/paywall", "paywall"],
    ["https://news.example/too-short", "extraction rejected: too_short"],
  ] as const;
  const message = await refusal(planGivenPages(
    given([named("recorded-news", READABLE), ...refused.map(([url]) => named("recorded-news", url))]),
    harvest, { boundary: { transport }, clock },
  ));
  expect(message).toStartWith("A given page could not be read: ");
  for (const [url, reason] of refused) expect(message).toContain(`${url} of feed recorded-news (${reason})`);
  expect(message).not.toContain(READABLE);
  expect(message).not.toContain("TEXT-THE-HOST-WROTE");
  // Every page was tried before the run failed.
  const requested = new Set(transport.requests.map(request => request.url.href));
  for (const url of [READABLE, ...refused.map(([address]) => address)]) expect(requested.has(url)).toBe(true);
});

test("a page whose feed is not active is refused before any request", async () => {
  const harvest = await loadHarvest();
  const transport = await recordedTransport();
  for (const feed of ["drafted-news", "unknown-news"]) {
    const message = await refusal(planGivenPages(
      given([named("recorded-news", READABLE), named(feed, "https://news.example/second")]), harvest, { boundary: { transport }, clock },
    ));
    expect(message).toContain(`${feed} is not one`);
  }
  expect(transport.requests).toEqual([]);
});

test("the planner's address, redirect and body-limit checks refuse a given page", async () => {
  const transport = await recordedTransport();
  const message = await refusal(planGivenPages(given([
    named("recorded-news", "http://127.0.0.1/secret"), named("recorded-news", "https://news.example/unsafe-redirect"),
  ]), await loadHarvest(), { boundary: { transport }, clock }));
  expect(message).toContain("http://127.0.0.1/secret of feed recorded-news (fetch failed: unsafe-target)");
  expect(message).toContain("https://news.example/unsafe-redirect of feed recorded-news (fetch failed: unsafe-target");
  expect(transport.requests.map(request => request.url.href)).toEqual(["https://news.example/unsafe-redirect"]);
  const limited = await recordedTransport();
  expect(await refusal(planGivenPages(given([named("recorded-news", READABLE)]),
    await loadHarvest({ extraction: { max_body_bytes: 1024 } }), { boundary: { transport: limited }, clock })))
    .toContain(`${READABLE} of feed recorded-news (fetch failed: body-too-large 200)`);
});

test("a page longer than the planner's input limit is cut at a word boundary and counted after the cut", async () => {
  const harvest = await loadHarvest({ harvest: { max_input_words: 40 } });
  const planned = await planGivenPages(given([named("recorded-news", READABLE)]), harvest,
    { boundary: { transport: await recordedTransport() }, clock });
  const [article] = planned.articles;
  expect(article?.word_count).toBe(40);
  expect(countWords(article!.article_text)).toBe(40);
});

test("a failure is printed without the checkout's location", () => {
  expect(describeFailure(new Error("ENOENT: no such file or directory, open '/work/repo/config/sources.json'"), "/work/repo/"))
    .toBe("ENOENT: no such file or directory, open 'config/sources.json'");
});

test("the script reads its request file, writes the artifact where it is told and writes none when a page fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "given-pages-"));
  try {
    for (const name of ["feed-ingest-plan-service.json", "feed-ingest-plan.json", "idhazh.json"]) {
      await Bun.write(join(root, "config", name), Bun.file(new URL(`../../../config/${name}`, import.meta.url)));
    }
    await Bun.write(join(root, "config", "sources.json"), JSON.stringify({ feeds: [source()] }));
    const request = (url: string) => Bun.write(join(root, "pages.json"), JSON.stringify({
      execution: 7001, commit: COMMIT, shard_count: 1, pages: [named("recorded-news", url)],
    }));
    const run = async (output: string) => runPlanGivenPages(
      root, ["--request", "pages.json", "--output", output], { GITHUB_RUN_ATTEMPT: "3" },
      { boundary: { transport: await recordedTransport() }, clock },
    );
    await request(READABLE);
    const planned = await run("out/selected-articles.json");
    const written = DigestSelectedArticlesArtifactSchema.parse(await Bun.file(join(root, "out", "selected-articles.json")).json());
    expect(written).toMatchObject({ date: "2026-12-17", run_id: "2026-12-17-7001", attempt: 3 });
    expect(planned).toEqual({ date: written.date, dispatch_count: 1, item_ids: written.articles.map(article => article.item_id) });
    await request("https://news.example/not-found");
    expect(await refusal(run("out/failed.json"))).toContain("https://news.example/not-found of feed recorded-news (fetch failed: http 404)");
    expect(await Bun.file(join(root, "out", "failed.json")).exists()).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
