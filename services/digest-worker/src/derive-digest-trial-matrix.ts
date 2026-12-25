/** Which shards does each runner of each enabled trial case work? */
import type { DigestTrialPolicy } from "./read-digest-trial-policy";

type TestCase = DigestTrialPolicy["test_cases"][number];

export function countDigestTrialShards(policy: DigestTrialPolicy): number {
  return Math.ceil(policy.articles_a_dispatch / policy.articles_a_shard);
}

/** Consecutive shard numbers, all worked at once against the runner's one model server. */
export function listDigestTrialShards(policy: DigestTrialPolicy, testCase: TestCase, runner: number): number[] {
  const slots = testCase.n_parallel ?? 1;
  const first = runner * slots;
  const end = Math.min(first + slots, countDigestTrialShards(policy));
  return Array.from({ length: Math.max(0, end - first) }, (_unused, index) => first + index);
}

/** Every enabled test case and runner a dispatch starts a job for, in config order. */
export function listDigestTrialRuns(policy: DigestTrialPolicy): { test_case: string; runner: number }[] {
  return policy.test_cases.filter(testCase => testCase.enabled).flatMap(testCase => {
    const runners = Math.ceil(countDigestTrialShards(policy) / (testCase.n_parallel ?? 1));
    return Array.from({ length: runners }, (_unused, runner) => ({ test_case: testCase.id, runner }));
  });
}
