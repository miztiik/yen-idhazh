import { expect, test } from "bun:test";
import { cutRepetition } from "../src/cut-repetition";
import { describeAnswerRun } from "../src/describe-answer-run";
import { orderCitedStories } from "../src/order-cited-stories";
import { promptOpensReasoning, readAnswer } from "../src/read-answer";
import { showDraft } from "../src/show-draft";
import { writeAnswerCopy } from "../src/write-answer-copy";

test("stories number by first citation, not by their place in the prompt", () => {
  const sentences = [{ cites: [2] }, { cites: [] }, { cites: [1, 2] }, { cites: [3] }];
  expect(orderCitedStories(sentences)).toEqual([2, 1, 3]);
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

test("the line under an answer names the model, the time, and the tokens and speed of both calls", () => {
  const timings = { first_word_ms: 2140, prefill_tokens: 1612, prefill_tps: 280, decode_tokens: 84, decode_tps: 12.4 };
  const rewrite = { first_word_ms: 300, prefill_tokens: 188, prefill_tps: 300, decode_tokens: 8, decode_tps: 20 };
  const none = { first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null };
  const plain = (run: ReturnType<typeof describeAnswerRun>) =>
    [run.model, run.facts].map(part => part?.replaceAll("\u00a0", " ") ?? null);
  expect(plain(describeAnswerRun({ name: "Gemma 3 1B", device: "webgpu" }, timings, 14_600, rewrite))).toEqual([
    "Gemma 3 1B",
    "15 s total \u00b7 1,892 tokens (1,800 in, 92 out) \u00b7 12 tokens/s \u00b7 first word after 2.1 s",
  ]);
  // A reply stopped on the CPU measured nothing, so the rewrite's counts alone are not shown.
  expect(plain(describeAnswerRun({ name: "Gemma 3 1B", device: "wasm" }, none, 42_000, rewrite)))
    .toEqual(["Gemma 3 1B on processor", "42 s total \u00b7 tokens not counted"]);
  expect(plain(describeAnswerRun(null, none, 180))).toEqual([null, "No model needed \u00b7 0.2 s"]);
});

test("a draft shows complete words only, without marks or any sentence naming a web address", () => {
  expect(showDraft("Rates rose [1]. Read bad-site.example today [2]. Banks are wai"))
    .toBe("Rates rose. Banks are");
  expect(showDraft("Rates rose [story 2")).toBe("Rates rose");
});

test("copying an answer keeps its citation numbers and lists the sources under them", () => {
  const text = writeAnswerCopy(
    [[{ text: "Rates rose.", cites: [1] }, { text: "Stocks fell.", cites: [1, 2] }]],
    [{ title: "Rates", source_name: "Mint", url: "https://a.test/1" },
      { title: "Stocks", source_name: "BBC", url: "https://a.test/2" }],
  );
  expect(text).toBe("Rates rose. [1] Stocks fell. [1] [2]\n\n"
    + "[1] Rates (Mint) https://a.test/1\n[2] Stocks (BBC) https://a.test/2");
});
