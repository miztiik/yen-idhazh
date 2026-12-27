/** Does text reach a model as sentences that fit its window, with every phoneme still tagged? */
import { beforeAll, expect, test } from "bun:test";
import { encodeChunks } from "../src/encode-phonemes";
import { loadPhonemizer } from "../src/phonemize-text";
import type { Phonemizer, PhonemeToken } from "../src/phonemize-text";

let phonemize: Phonemizer;
beforeAll(async () => {
  phonemize = await loadPhonemizer("gb");
});

// Any one-to-one symbol numbering shows where each phoneme went.
const numberSymbols = (tokens: PhonemeToken[]) =>
  Object.fromEntries([" ", ...new Set(tokens.flatMap(token => [...token.phonemes]))].map((symbol, i) => [symbol, i + 1]));

test("a title's full stop does not end a sentence", () => {
  const { tokens } = phonemize("Dr. Smith arrived. He left early.");
  expect(encodeChunks(tokens, { ids: numberSymbols(tokens) }, 500)).toHaveLength(2);
});

test("a long sentence is cut after a comma inside the window, and tags stay with their phonemes", () => {
  const { tokens } = phonemize("The minister, speaking in London, said the rules would change next year.");
  const ids = numberSymbols(tokens);
  const chunks = encodeChunks(tokens, { ids, tags: { "<sp>": 1, ",": 2 } }, 30);
  expect(chunks.length).toBeGreaterThan(1);
  for (const chunk of chunks) {
    expect(chunk.ids.length - 2).toBeLessThanOrEqual(30);
    expect(chunk.tags).toHaveLength(chunk.ids.length);
  }
  expect(chunks[0]!.ids.at(-2)).toBe(ids[","]!);
  expect(chunks[0]!.tags.at(-2)).toBe(2);
});

test("a sentence below the minimum is read with its neighbour, never past the window", () => {
  const sentence = (phonemes: string): PhonemeToken[] => [
    { text: "word", phonemes, tag: "NN", space: false },
    { text: ".", phonemes: ".", tag: ".", space: true },
  ];
  const tokens = [...sentence("sˈIəns"), ...sentence("mˈæps")];
  const vocabulary = { ids: numberSymbols(tokens) };
  expect(encodeChunks(tokens, vocabulary, 500)).toHaveLength(2);
  expect(encodeChunks(tokens, vocabulary, 500, 20)).toHaveLength(1);
  expect(encodeChunks(tokens, vocabulary, 12, 20)).toHaveLength(2);
});

test("a word no dictionary holds is reported as guessed", () => {
  expect(phonemize("Zyphrolix shares rose.").guessed).toEqual(["Zyphrolix"]);
});
