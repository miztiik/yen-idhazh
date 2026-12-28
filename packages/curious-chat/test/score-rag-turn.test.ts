import { expect, test } from "bun:test";
import {
  answerCorrectness, answerRelevancy, contextPrecision, contextRecall, harmonicMean,
} from "../src/score-rag-turn";

test("RAGAS measures reward useful stories ranked first and answers that stay on the question", () => {
  expect(contextPrecision([true, false])).toBe(1);
  expect(contextPrecision([false, true, true])).toBeCloseTo((1 / 2 + 2 / 3) / 2);
  expect(contextPrecision([false, false])).toBe(0);
  expect(contextRecall(["a", "b"], ["b", "c"])).toBe(0.5);
  expect(answerRelevancy([0.6, 0.8], false)).toBeCloseTo(0.7);
  expect(answerRelevancy([0.9], true)).toBe(0);
  // No fact in common leaves only the similarity's quarter.
  expect(answerCorrectness({ tp: 0, fp: 2, fn: 1 }, 0.8)).toBeCloseTo(0.2);
  expect(answerCorrectness({ tp: 2, fp: 0, fn: 0 }, 1)).toBe(1);
  expect(harmonicMean(0, 0)).toBe(0);
  expect(harmonicMean(1, 0.5)).toBeCloseTo(2 / 3);
});
