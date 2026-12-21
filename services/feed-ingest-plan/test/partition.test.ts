/** Does packing preserve chosen content and deterministic worker choices without storage? */
import { expect, test } from "bun:test";
import { partitionArticles } from "../src/partition-article-shards/shard-packer";
import { deriveDispatchCount, resolvePartitionRequest } from "../src/partition-article-shards/partition-input";
import { fixtureInput } from "./partition-recordings";

test("uneven curated selections have exact greedy assignments and lower spread than round robin", async () => {
  const input = await fixtureInput();
  const articles = input.curation.articles;
  expect(articles.map(article => article.estimated_work)).toEqual(input.fixture.word_work);
  const packed = partitionArticles(articles, { strategy: "bin-pack", dispatch_count: 2 });
  const round = partitionArticles(articles, { strategy: "round-robin", dispatch_count: 2 });
  expect(packed.articles.map(row => row.worker_assignment)).toEqual(input.fixture.bin_pack_workers);
  expect(packed.work).toEqual(input.fixture.bin_pack_work);
  expect(round.articles.map(row => row.worker_assignment)).toEqual(input.fixture.round_robin_workers);
  expect(round.work).toEqual(input.fixture.round_robin_work);
  const spread = (work: number[]) => Math.max(...work) - Math.min(...work);
  expect(spread(packed.work)).toBeLessThan(spread(round.work));
  expect(partitionArticles([...articles].reverse(), { strategy: "bin-pack", dispatch_count: 2 })).toEqual(packed);
  expect(packed.articles.map(({ worker_assignment: _worker, ...article }) => article))
    .toEqual(articles.map(({ worker_assignment: _worker, ...article }) => article));
});

test("equal work, fewer articles, empty selection and none keep exact selected identities", async () => {
  const { curation } = await fixtureInput({ words: [4, 4, 4] });
  for (const strategy of ["bin-pack", "round-robin"] as const) {
    const equal = partitionArticles(curation.articles, { strategy, dispatch_count: 2 });
    expect(equal.articles.map(row => row.worker_assignment)).toEqual([0, 1, 0]);
    expect(equal.work).toEqual([8, 4]);
    expect(partitionArticles(curation.articles.slice(0, 1), { strategy, dispatch_count: 4 }).work).toEqual([4, 0, 0, 0]);
  }
  const none = partitionArticles(curation.articles, { strategy: "none", dispatch_count: 1 });
  expect(none.articles.every(row => row.worker_assignment === 0)).toBe(true);
  expect(none.work).toEqual([12]);
  expect(partitionArticles([], { strategy: "bin-pack", dispatch_count: 4 }))
    .toEqual({ strategy: "bin-pack", dispatch_count: 4, work: [0, 0, 0, 0], articles: [] });
});

test("request-only validation refuses invalid counts before content or harvest is required", () => {
  const config = { default_strategy: "bin-pack" as const, shard_size: 5, min_shards: 2, max_shards: 8 };
  expect(resolvePartitionRequest(config)).toEqual({ strategy: "bin-pack" });
  expect(resolvePartitionRequest(config, { strategy: "none" })).toEqual({ strategy: "none", shards: 1 });
  expect(resolvePartitionRequest(config, { strategy: "none", shards: 1 }).shards).toBe(1);
  expect(resolvePartitionRequest(config, { shards: 8 }).shards).toBe(8);
  for (const shards of [0, -1, 1, 9, 1.5, NaN, Infinity]) expect(() => resolvePartitionRequest(config, { shards })).toThrow();
  expect(() => resolvePartitionRequest(config, { strategy: "none", shards: 2 })).toThrow("none");
  expect(() => resolvePartitionRequest({ ...config, shard_size: 0 })).toThrow();
  expect(() => resolvePartitionRequest({ ...config, min_shards: 10 })).toThrow();
});

test("the worker count follows the selected articles and the committed cap", async () => {
  const { partition: config } = await Bun.file(new URL("../../../config/feed-ingest-plan.json", import.meta.url)).json();
  expect([0, 1, 5, 6, 10, 11, 40, 41, 80, 100].map(selected => deriveDispatchCount(config, selected)))
    .toEqual([1, 1, 1, 2, 2, 3, 8, 9, 16, 16]);
  expect(deriveDispatchCount({ ...config, max_shards: 12 }, 100)).toBe(12);
  expect(deriveDispatchCount({ ...config, min_shards: 2 }, 3)).toBe(2);
  expect(deriveDispatchCount({ ...config, shard_size: 3 }, 7)).toBe(3);
});

test("missing content, duplicate URLs and invalid ranks are refused without mutation", async () => {
  const { curation } = await fixtureInput({ count: 1 });
  const articles = curation.articles;
  const snapshot = structuredClone(articles);
  const controls = { strategy: "bin-pack" as const, dispatch_count: 2 };
  expect(() => partitionArticles([{ ...articles[0]!, article_text: undefined } as never], controls)).toThrow();
  expect(() => partitionArticles([...articles, ...articles], controls)).toThrow("distinct");
  for (const patch of [{ editorial_rank: 2 }, { estimated_work: -1 }, { worker_assignment: -1 }, { article_text: null }]) {
    expect(() => partitionArticles([{ ...articles[0]!, ...patch } as never], controls)).toThrow();
  }
  expect(articles).toEqual(snapshot);
});

test("packing retains original timing, accounting dates and text", async () => {
  const input = await fixtureInput({ count: 1 });
  const publication = "2026-10-20T23:55:00Z";
  const article = { ...input.curation.articles[0]!, published_at: publication, timing_at: publication, age_hours: 12 + 5 / 60 };
  const packed = partitionArticles([article], { strategy: "none", dispatch_count: 1 });
  expect(packed.articles[0]).toEqual({ ...article, worker_assignment: 0 });
  expect(article.worker_assignment).toBeNull();
});

test("configured screening, curation and packing preserve chosen originals", async () => {
  const input = await fixtureInput({ count: 2 });
  const original = structuredClone(input.candidates);
  expect(input.screening.admitted).toHaveLength(2);
  const result = partitionArticles(input.curation.articles, { strategy: "bin-pack", dispatch_count: 2 });
  expect(result.articles).toHaveLength(2);
  expect(result.articles.map(article => article.article_text)).toEqual(original.map(candidate => candidate.article_text));
  expect(input.candidates).toEqual(original);
  expect(result.articles.every(article => !("policy" in article) && !("labels" in article))).toBe(true);
});
