import { expect, test } from "bun:test";
import { listFinishedSteps } from "../src/list-finished-steps";

test("each finished stage adds its finding, in the order the reader saw them", () => {
  expect(listFinishedSteps({ rewrite: "harbour strike", found: 12, kept: 6, drafted: 1 })).toEqual([
    'Searched for "harbour strike"', "Found 12 stories", "Kept the closest 6", "Wrote a draft of 1 word",
  ]);
});

test("a stage that has not finished, or kept nothing, adds no line", () => {
  expect(listFinishedSteps({ rewrite: null, found: 0, kept: 0, drafted: null })).toEqual(["Found 0 stories"]);
});
