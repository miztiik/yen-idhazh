import { expect, test } from "bun:test";
import { checkAnswer, isRefusal, saysNotCovered, saysOnlyNotCovered, splitAnswer, type CitableStory } from "../src/check-answer";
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
const stop = new Set(settings.stop_words);
// The verifier's recorded reading: each story entails his death and contradicts that he lives.
const judges: Judges = {
  models: { reranker: "r", verifier: "v" },
  relevance: async (_query, passages) => passages.map(() => 0),
  entailment: async pairs => pairs.map(([, claim]) => ({
    entail: /\bdied\b/u.test(claim) ? 0.9 : 0.05,
    contradict: /\balive\b/u.test(claim) ? 0.95 : 0.05,
  })),
};
const check = (answer: string, using: Judges | null = judges, chosen: CitableStory[] = stories) =>
  checkAnswer(answer, chosen, { judges: using, settings: settings.verify, stop });

test("sentences keep their own citations, wherever the model writes them", () => {
  expect(splitAnswer("The library is open. [1] Mr. Rao said so [1, 2].\n- **Bridge:** one lane closes [2][3]")).toEqual([
    { text: "The library is open.", wrote: [1] },
    { text: "Mr. Rao said so.", wrote: [1, 2] },
    { text: "Bridge: one lane closes", wrote: [2, 3] },
  ]);
  // A number stays with its abbreviation, and a removed mark leaves no dangling words or comma.
  expect(splitAnswer("It cost Rs. 400 crore, as stated in [1]. His film was Juror No. 2, [2].")).toEqual([
    { text: "It cost Rs. 400 crore.", wrote: [1] },
    { text: "His film was Juror No. 2.", wrote: [2] },
  ]);
  // The story credit a model copies from the prompt is not part of the fact.
  expect(splitAnswer("Mint, 25 December 2026 \u2013 He was 96 [1]. Skyroot broke ground (Business Today, 25 December 2026) [2]."))
    .toEqual([{ text: "He was 96.", wrote: [1] }, { text: "Skyroot broke ground.", wrote: [2] }]);
});

// A verifier that finds every claim in every story.
const entailed: Judges = { ...judges, entailment: async pairs => pairs.map(() => ({ entail: 0.9, contradict: 0 })) };

test("a figure written as money must be money in a story", async () => {
  const rate = { ...stories[0]!, text: "The rupee rose to 96.65 against the US dollar on a \u20b9400-crore deal." };
  const { sentences } = await check("The bank sold $96.65 [1]. The deal is 400 crore rupees [1].", entailed, [rate]);
  expect(sentences.map(one => one.verdict)).toEqual(["unconfirmed", "supported"]);
});

test("a claim its stories contradict is never supported, however close in meaning", async () => {
  const { sentences, flags } = await check("Clint Eastwood is still alive [1]. Clint Eastwood died aged 96 [2].");
  expect(sentences.map(one => [one.verdict, one.cites])).toEqual([["contradicted", [1]], ["supported", [2]]]);
  expect(flags).toContain("contradicted_sentence");
});

test("a cited story is read even when other stories share more of the claim's words", async () => {
  // Only the closest passage is read, and it is the obituary's: the citation brings the second story in.
  const { sentences } = await checkAnswer("He died peacefully at his home, aged 96 [2].", stories,
    { judges, settings: { ...settings.verify, passages: 1 }, stop });
  expect(sentences[0]).toMatchObject({ verdict: "supported", cites: [2], supporting: [1, 2] });
});

test("a leading Yes or label is dropped, a figure must be in a supporting story, and a lone word claims nothing",
  async () => {
    const { sentences } = await check("Yes, he died on December 22 [1]. His age: He died aged 97 [1].");
    expect(sentences.map(one => [one.text, one.verdict, one.cites])).toEqual([
      // Both stories entail it; only the second holds the day, so the citation moves there.
      ["He died on December 22.", "supported", [2]],
      ["He died aged 97.", "unconfirmed", [1]],
    ]);
    expect(sentences[1]!.flags).toEqual(["unsupported_number", "unsupported_sentence"]);
    expect((await check("The story confirms he died [1].")).sentences[0]!.text).toBe("He died.");
    for (const nothing of ["No.", "He", "What happens next?"]) {
      expect((await check(nothing)).sentences[0]).toMatchObject({ claim: false, verdict: null });
    }
  });

test("a disputed claim needs a strong entailment, and a passage can dispute what it also entails", async () => {
  const third = { ...stories[0]!, item_id: "third", text: "Another report on the mine." };
  const read = (entail: number, contradict: number): Judges => ({
    ...judges,
    entailment: async pairs => pairs.map(([premise]) => (premise === third.text
      ? { entail, contradict } : { entail: 0, contradict: 0.9 })),
  });
  const mine = { ...stories[1]!, item_id: "fourth", text: "The mine is closed." };
  const shut = { ...stories[0]!, text: "The mine shut." };
  const checkWith = async (judge: Judges, chosen: CitableStory[]) =>
    (await check("The mine runs [1].", judge, chosen)).sentences[0]!.verdict;
  // Two stories dispute it, but one entails it strongly.
  expect(await checkWith(read(0.95, 0), [third, shut, mine])).toBe("supported");
  expect(await checkWith(read(0.8, 0), [third, shut])).toBe("contradicted");
  // The check keeps the passage behind each score and names the disputing story.
  const [traced] = (await check("The mine runs [1].", read(0.8, 0), [third, shut])).sentences;
  expect(traced).toMatchObject({ disputing: [2], entail_from: { story: 1 }, contradict_from: { story: 2 } });
  expect(traced!.contradict_from!.passage).toContain("The mine shut.");
  // Alone: a passage that contradicts it more than it entails it disputes it.
  expect(await checkWith(read(0.6, 0.99), [third])).toBe("contradicted");
  expect(await checkWith(read(0.6, 0.1), [third])).toBe("supported");
  // A story that entails it in one passage does not dispute it in another, and a passage sharing
  // too few of its words disputes nothing.
  const both = { ...third, text: "Another report on the mine.\nMint, 26 December 2026\nThe mine stayed shut." };
  const split: Judges = {
    ...judges,
    entailment: async pairs => pairs.map(([premise]) => (premise.includes("stayed")
      ? { entail: 0, contradict: 0.99 } : { entail: 0.6, contradict: 0 })),
  };
  expect(await checkWith(split, [both])).toBe("supported");
  const unrelated: Judges = { ...judges, entailment: async pairs => pairs.map(() => ({ entail: 0, contradict: 0.99 })) };
  expect(await checkWith(unrelated, [{ ...third, text: "Markets rose." }])).toBe("unconfirmed");
  expect((await check("Clint Eastwood died aged 96 [1].", null)).sentences[0]!.verdict).toBe("unconfirmed");
});

test("a date a story does not report cannot be disputed by it, and only punctuated Yes or No is dropped", async () => {
  // The recorded reading: the report naming only the weekday calls the date a contradiction.
  const weekday: Judges = {
    ...judges,
    entailment: async pairs => pairs.map(([premise]) => (premise.includes("Juror")
      ? { entail: 0.9, contradict: 0 } : { entail: 0.01, contradict: 0.99 })),
  };
  const { sentences } = await check("Based on the news reports, he died on December 22 [2].", weekday);
  expect(sentences.map(one => [one.text, one.verdict])).toEqual([["He died on December 22.", "supported"]]);
  // Alone, the weekday report cannot contradict a date it never states.
  const alone = await check("He died on December 22 [1].", weekday, [stories[0]!]);
  expect(alone.sentences[0]!.verdict).toBe("unconfirmed");
  expect((await check("No new films were made [1].")).sentences[0]!.text).toBe("No new films were made.");
});

test("an uncited claim's figures are looked for in every story read", async () => {
  const { sentences } = await check("He was 96. He was 97.");
  expect(sentences.map(one => one.flags.includes("unsupported_number"))).toEqual([false, true]);
});

test("markup, talk about answering and a refusal state nothing", async () => {
  expect((await check("Okay, let's analyze the provided text.")).sentences[0]!.claim).toBe(false);
  const { sentences, refused } = await check(
    "Okay, here's my answer, following your instructions.<br> The evidence does not contain information about that.");
  expect(sentences.map(one => one.claim)).toEqual([false, false]);
  expect(refused).toBe(true);
});

test("an answer that only says the stories do not cover it is a refusal", async () => {
  expect((await check("The digest stories do not cover this.")).refused).toBe(true);
  expect((await check("The stories do not say why, but he died [1].")).refused).toBe(false);
  expect(isRefusal("The bridge is not mentioned in any story.")).toBe(true);
  // What the page shows for "the text does not say".
  expect(isRefusal("The coverage does not say when the bridge opens.")).toBe(true);
  expect(isRefusal("I don't know if he is alive.")).toBe(true);
  expect(isRefusal("The mayor did not say when the bridge opens.")).toBe(false);
  // Saying so first, then what is closest, still says the stories do not cover it.
  expect(saysNotCovered("None of these stories cover that. The closest report says he died [1].")).toBe(true);
  expect(saysNotCovered("He died at 96 [1]. The stories do not say where.")).toBe(true);
  expect(saysNotCovered("He died at 96 [1]. He directed films. The stories do not say where.")).toBe(false);
  // Only a whole answer of refusals leaves nothing to follow up.
  expect(saysOnlyNotCovered("I don't know. None of the stories mention the 1950 World Cup.")).toBe(true);
  expect(saysOnlyNotCovered("I don't know. India won the T20 World Cup [1].")).toBe(false);
});
