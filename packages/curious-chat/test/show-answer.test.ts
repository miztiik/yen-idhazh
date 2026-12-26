import { expect, test } from "bun:test";
import { cleanStreamedText } from "../src/clean-streamed-text";
import { describeAnswerRun } from "../src/describe-answer-run";
import { orderCitedStories } from "../src/order-cited-stories";

test("stories number by first citation, not by their place in the prompt", () => {
  const sentences = [{ cites: [2] }, { cites: [] }, { cites: [1, 2] }, { cites: [3] }];
  expect(orderCitedStories(sentences)).toEqual([2, 1, 3]);
});

test("a streamed answer shows no citation mark, even a half-written one", () => {
  expect(cleanStreamedText("Rates rose [2]. **Banks** expect more [1")).toBe("Rates rose. Banks expect more");
});

test("the line under an answer names model, first token, speed and total, and leaves out what was not measured", () => {
  const timings = { first_word_ms: 2140, prefill_tokens: 600, prefill_tps: 280, decode_tokens: 80, decode_tps: 12.4 };
  expect(describeAnswerRun("gemma-3-1b-gpu", timings, 14_600)).toBe("gemma-3-1b-gpu \u00b7 TTFT 2.1 s \u00b7 12 tok/s \u00b7 15 s");
  expect(describeAnswerRun(null, { ...timings, first_word_ms: null, decode_tps: null }, 180)).toBe("no model \u00b7 0.2 s");
});
