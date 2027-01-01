import { expect, test } from "bun:test";
import { join } from "node:path";
import type { Generate } from "../src/generate-thinkle-reply";
import { loadThinkleConfig } from "../src/load-thinkle-config";
import { screenThinkles } from "../src/screen-thinkles";

const config = await loadThinkleConfig(join(import.meta.dir, "..", "..", ".."));
const settings = { ...config.settings, screen: { batch: 2, keep: 2, minutes: 1 } };
const offers = Array.from({ length: 6 }, (_, index) => ({ item_id: `news-0${index + 1}`, title: `Story ${index + 1}` }));

const screen = (replies: string[], clock: number[]) => {
  const generate: Generate = async () => replies.shift() ?? "not json";
  return screenThinkles({
    offers, prompt: config.prompts.screen, settings, generate, shuffle: values => [...values],
    signal: AbortSignal.timeout(1000), now: () => clock.shift() ?? 0,
  });
};

test("takes every batch's best before any second, and starts no batch once the time is spent", async () => {
  const both = JSON.stringify({ keep: [2, 1] });
  expect(await screen([both, both, both], [0, 0, 0, 60_000])).toEqual({
    screened: 4, failed_batches: 0, kept: ["news-02", "news-04", "news-01", "news-03"],
  });
});

test("skips a batch that fails, and fails only when none answers", async () => {
  expect(await screen(["oops", JSON.stringify({ keep: [] }), JSON.stringify({ keep: [1] })], [])).toEqual({
    screened: 4, failed_batches: 1, kept: ["news-05"],
  });
  await expect(screen([], [])).rejects.toThrow("No batch");
});
