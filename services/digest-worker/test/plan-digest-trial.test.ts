import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { drawDigestTrialPages } from "../scripts/draw-digest-trial-pages";
import { listDigestTrialRuns, listDigestTrialShards } from "../src/derive-digest-trial-matrix";
import { DigestTrialPolicySchema, readDigestTrialPolicy } from "../src/read-digest-trial-policy";

const candidates = Array.from({ length: 20 }, (_unused, index) => ({
  url: `https://example.com/page-${index}`, source_id: `feed-${index}`, title: `Page ${index}`,
}));
const settings = {
  version: "2026-09-29", articles_a_dispatch: 3, candidates,
  test_cases: [
    { id: "pairs", enabled: true, n_parallel: 2 },
    { id: "off", enabled: false },
  ],
};

test("the committed trial settings are accepted", async () => {
  const policy = await readDigestTrialPolicy(resolve(import.meta.dir, "..", "..", ".."));
  expect(listDigestTrialRuns(policy).length).toBeGreaterThan(0);
});

test("the same seed draws the same pages, and another seed draws others", () => {
  const policy = DigestTrialPolicySchema.parse(settings);
  const drawn = drawDigestTrialPages(policy, "4101");
  expect(drawn).toEqual(drawDigestTrialPages(policy, "4101"));
  expect(drawn).toHaveLength(3);
  expect(drawDigestTrialPages(policy, "4102")).not.toEqual(drawn);
});

test("each enabled case starts one runner for every slot group of its shards", () => {
  const policy = DigestTrialPolicySchema.parse(settings);
  expect(listDigestTrialRuns(policy)).toEqual([{ test_case: "pairs", runner: 0 }, { test_case: "pairs", runner: 1 }]);
  expect(listDigestTrialShards(policy, policy.test_cases[0]!, 0)).toEqual([0, 1]);
  expect(listDigestTrialShards(policy, policy.test_cases[0]!, 1)).toEqual([2]);
  expect(listDigestTrialShards(policy, policy.test_cases[0]!, 2)).toEqual([]);
});

test.each([
  ["two candidates on one feed", { candidates: [...candidates.slice(1), { ...candidates[0]!, source_id: "feed-1" }] }],
  ["a blank headline", { candidates: [{ ...candidates[0]!, title: "   " }, ...candidates.slice(1)] }],
  ["fewer candidates than the draw needs to be a draw", { candidates: candidates.slice(1) }],
  ["no enabled case", { test_cases: [{ id: "off", enabled: false }] }],
])("a config with %s is refused", (_name, change) => {
  expect(DigestTrialPolicySchema.safeParse({ ...settings, ...change }).success).toBe(false);
});
