import { expect, test } from "bun:test";
import type { GatheredStory } from "../src/gather-stories";
import { summariseRanking } from "../src/summarise-ranking";

const story = (item_id: string, date = "2026-12-28", same_story_as: string | null = null): GatheredStory => ({
  date, item_id, title: item_id, summary: "", source_name: "Mint", source_id: "mint", published_at: null, score: 0,
  same_story_as,
});
const scored = (stories: GatheredStory[], logits: (number | null)[]) => stories.map(({ date, item_id }, at) =>
  ({ date, item_id, score: 0, rerank: logits[at]!, search_rerank: null, kept: false }));
const rows = (list: { item_id: string; found: number | null; repeats: boolean }[]) =>
  list.map(({ item_id, found, repeats }) => [item_id, found, repeats]);

test("ranking names what was read, in prompt order, and the closest left out with why they sit there", () => {
  const gathered = [
    story("first"), story("retold", "2026-12-28", "first"), story("best"), story("weak"),
    story("old", "2026-12-01"),
  ];
  const ranking = summariseRanking(gathered, [gathered[2]!, gathered[0]!], scored(gathered, [1, 2, 4, -3, 0]),
    { windowFrom: "2026-12-16", listed: 2 });
  expect(ranking.reranked).toBe(true);
  expect(rows(ranking.read)).toEqual([["best", 3, false], ["first", 1, false]]);
  // Another telling of a read story is named, and a background story has no place in the window's search.
  expect(rows(ranking.passed)).toEqual([["retold", 2, true], ["old", null, false]]);
  expect(ranking.others).toBe(1);
});

test("without the reranker the search order stands", () => {
  const gathered = [story("a"), story("b"), story("c")];
  const ranking = summariseRanking(gathered, [gathered[0]!], scored(gathered, [null, null, null]),
    { windowFrom: null, listed: 5 });
  expect([ranking.reranked, rows(ranking.passed)]).toEqual([false, [["b", 2, false], ["c", 3, false]]]);
});
