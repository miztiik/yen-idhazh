import { expect, test } from "bun:test";
import { sampleDigestEvaluationRun } from "../src/sample-digest-evaluation-run";

test("keeps the existing run cohort and its strict boundary", () => {
  const runId = "2026-12-18-17";
  expect(sampleDigestEvaluationRun(runId, 0.2445775435863885)).toBe(false);
  expect(sampleDigestEvaluationRun(runId, 0.245)).toBe(true);
  expect(sampleDigestEvaluationRun(runId, 1)).toBe(true);
});
