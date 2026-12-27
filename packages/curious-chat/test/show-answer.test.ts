import { expect, test } from "bun:test";
import { cleanStreamedText } from "../src/clean-streamed-text";
import { cutRepetition } from "../src/cut-repetition";
import { describeAnswerRun } from "../src/describe-answer-run";
import { orderCitedStories } from "../src/order-cited-stories";
import { promptOpensReasoning, readAnswer } from "../src/read-answer";

test("stories number by first citation, not by their place in the prompt", () => {
  const sentences = [{ cites: [2] }, { cites: [] }, { cites: [1, 2] }, { cites: [3] }];
  expect(orderCitedStories(sentences)).toEqual([2, 1, 3]);
});

test("a streamed answer shows no citation mark, even a half-written one", () => {
  expect(cleanStreamedText("Rates rose [2]. **Banks** expect more [1")).toBe("Rates rose. Banks expect more");
});

test("a reply is cut where it repeats a sentence, as a small model looping on the refusal does", () => {
  const refusal = "The digest stories do not cover this.";
  expect(cutRepetition(`${refusal} ${refusal} ${refusal}\n${refusal}`)).toBe(refusal);
  expect(cutRepetition("Missiles hit the city overnight. [1] Missiles hit the city overnight. [2]"))
    .toBe("Missiles hit the city overnight. [1]");
  // A repeat still being written, short pieces and new sentences stay.
  expect(cutRepetition("Missiles hit the city overnight. Missiles hit the city")).toBeNull();
  expect(cutRepetition("The U.S. Navy sailed. The U.S. Army stayed. Both said so.")).toBeNull();
});

test("an answer is what follows the reasoning, and none shows while it is unfinished", () => {
  expect(readAnswer("<think>Weigh it.</think>\nRates rose.", false)).toBe("Rates rose.");
  expect(readAnswer("Weigh it.</think>Rates rose.", promptOpensReasoning("<|assistant|>\n<think>\n"))).toBe("Rates rose.");
  // Out of room while thinking: no answer, whether the model or its template opened the block.
  expect(readAnswer("<think>Weigh it", promptOpensReasoning("<think></think>\n<|assistant|>\n"))).toBe("");
  expect(readAnswer("Weigh it", true)).toBe("");
  expect(readAnswer("Rates rose <thi", false)).toBe("Rates rose ");
  expect(readAnswer("2 < 3", false)).toBe("2 < 3");
});

test("the lines under an answer name the model and its tokens in and out, and leave out what was not measured", () => {
  const timings = { first_word_ms: 2140, prefill_tokens: 1612, prefill_tps: 280, decode_tokens: 84, decode_tps: 12.4 };
  const none = { first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null };
  const plain = (run: ReturnType<typeof describeAnswerRun>) =>
    [run.model, run.first, run.second].map(part => part?.replaceAll("\u00a0", " ") ?? null);
  expect(plain(describeAnswerRun({ name: "Gemma 3 1B", device: "webgpu" }, timings, 14_600)))
    .toEqual(["Gemma 3 1B", "1,612 tokens in, 84 out", "first word after 2.1 s \u00b7 12 tokens/s \u00b7 15 s total"]);
  // A reply stopped on the CPU measured nothing.
  expect(plain(describeAnswerRun({ name: "Gemma 3 1B", device: "wasm" }, none, 42_000)))
    .toEqual(["Gemma 3 1B on processor", "tokens not counted", "42 s total"]);
  expect(plain(describeAnswerRun(null, none, 180))).toEqual([null, "No model needed \u00b7 0.2 s", ""]);
});
