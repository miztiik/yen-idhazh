import { expect, test } from "bun:test";
import { checkAnswer, isRefusal, splitAnswer, type CitableStory } from "../src/check-answer";
import { ChatConfigSchema } from "../src/declare-chat-config";
import type { Judges } from "../src/load-helper-models";

const { browser: settings } = ChatConfigSchema.parse(
  await Bun.file(new URL("../../../config/curious-chat/settings.json", import.meta.url)).json(),
);

const stories: CitableStory[] = [
  { date: "2026-12-23", item_id: "obit", title: "Clint Eastwood dies at 96",
    text: "Clint Eastwood dies at 96\nDeutsche Welle, 23 December 2026\nHe died peacefully on Tuesday at his home." },
  { date: "2026-12-26", item_id: "film", title: "The Beguiled",
    text: "The Beguiled\nScroll.in, 26 December 2026\nEastwood, who died on December 22 aged 96, made Juror #2." },
];
// Every text is near every other, so the verifier reads every premise.
const embed = async () => [1];
// The verifier's recorded reading: each story entails his death and contradicts that he lives.
const judges: Judges = {
  models: { reranker: "r", verifier: "v" },
  relevance: async (_query, passages) => passages.map(() => 0),
  entailment: async pairs => pairs.map(([, claim]) => ({
    entail: /\bdied\b/u.test(claim) ? 0.9 : 0.05,
    contradict: /\balive\b/u.test(claim) ? 0.95 : 0.05,
  })),
};
const check = (answer: string, using: Judges | null = judges) =>
  checkAnswer(answer, stories, [], { judges: using, embed, settings: settings.verify });

test("sentences keep their own citations, wherever the model writes them", () => {
  expect(splitAnswer("The library is open. [1] Mr. Rao said so [1, 2].\n- **Bridge:** one lane closes [2][3]")).toEqual([
    { text: "The library is open.", wrote: [1] },
    { text: "Mr. Rao said so.", wrote: [1, 2] },
    { text: "Bridge: one lane closes", wrote: [2, 3] },
  ]);
});

test("a claim its stories contradict is never supported, however close in meaning", async () => {
  const { sentences, cited, flags } = await check("Clint Eastwood is still alive [1]. Clint Eastwood died aged 96 [2].");
  expect(sentences.map(one => [one.verdict, one.cites])).toEqual([["contradicted", [1]], ["supported", [2]]]);
  expect(cited.map(story => story.item_id)).toEqual(["film"]);
  expect(flags).toContain("contradicted_sentence");
});

test("a leading Yes is dropped, a figure must be in a supporting story, and a bare No claims nothing", async () => {
  const { sentences } = await check("Yes, he died on December 22 [1]. He died aged 97 [1].");
  expect(sentences.map(one => [one.text, one.verdict, one.cites])).toEqual([
    // Both stories entail it; only the second holds the day, so the citation moves there.
    ["He died on December 22.", "supported", [2]],
    ["He died aged 97.", "unconfirmed", [1]],
  ]);
  expect(sentences[1]!.flags).toEqual(["unsupported_number", "unsupported_sentence"]);
  expect((await check("No.")).sentences[0]).toMatchObject({ claim: false, verdict: null });
});

test("a claim more stories contradict than support stays out, and without a verifier nothing is shown", async () => {
  const third = { ...stories[0]!, item_id: "third", text: "Another report." };
  const split: Judges = {
    ...judges,
    entailment: async pairs => pairs.map(([premise]) => (premise === third.text
      ? { entail: 0.8, contradict: 0 } : { entail: 0, contradict: 0.9 })),
  };
  const checkWith = (chosen: CitableStory[]) =>
    checkAnswer("The mine runs [1].", chosen, [], { judges: split, embed, settings: settings.verify });
  const fourth = { ...stories[1]!, item_id: "fourth" };
  expect((await checkWith([third, stories[0]!, fourth])).sentences[0]!.verdict).toBe("contradicted");
  expect((await checkWith([third, stories[0]!])).sentences[0]!.verdict).toBe("supported");
  expect((await check("Clint Eastwood died aged 96 [1].", null)).sentences[0]!.verdict).toBe("unconfirmed");
});

test("a date a story does not report cannot be disputed by it, and only punctuated Yes or No is dropped", async () => {
  // The recorded reading: the report naming only the weekday calls the date a contradiction.
  const weekday: Judges = {
    ...judges,
    entailment: async pairs => pairs.map(([premise]) => (premise === stories[1]!.text
      ? { entail: 0.9, contradict: 0 } : { entail: 0.01, contradict: 0.99 })),
  };
  const { sentences } = await check("The evidence suggests that he died on December 22 [2].", weekday);
  expect(sentences.map(one => [one.text, one.verdict])).toEqual([["He died on December 22.", "supported"]]);
  expect((await check("No new films were made [1].")).sentences[0]!.text).toBe("No new films were made.");
});

test("markup, talk about answering and a refusal state nothing", async () => {
  const { sentences, refused } = await check(
    "Okay, here's my answer, following your instructions.<br> The evidence does not contain information about that.");
  expect(sentences.map(one => one.claim)).toEqual([false, false]);
  expect(refused).toBe(true);
});

test("an answer that only says the stories do not cover it is a refusal", async () => {
  expect((await check("The digest stories do not cover this.")).refused).toBe(true);
  expect((await check("The stories do not say why, but he died [1].")).refused).toBe(false);
  expect(isRefusal("The bridge is not mentioned in any story.")).toBe(true);
  expect(isRefusal("The mayor did not say when the bridge opens.")).toBe(false);
});
