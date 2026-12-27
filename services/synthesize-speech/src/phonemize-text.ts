/** Which Kokoro phonemes and part-of-speech tags does one text become? */
/// <reference path="./misaki-js.d.ts" />
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createBart, createG2P, createTagger, createTokenizer, DATA_DIR, Lexicon, normalize } from "misaki-js";
import type { PhonemeDictionary } from "./declare-model-registry";

export type PhonemeToken = { text: string; phonemes: string; tag: string; space: boolean };
export type Phonemized = { tokens: PhonemeToken[]; guessed: string[] };
export type Phonemizer = (text: string) => Phonemized;

/** One phonemizer per dictionary, loaded on first use and shared by every caller. */
export function createPhonemizers() {
  const loaded = new Map<PhonemeDictionary, Promise<Phonemizer>>();
  return (dictionary: PhonemeDictionary): Promise<Phonemizer> => {
    let loading = loaded.get(dictionary);
    if (!loading) loaded.set(dictionary, loading = loadPhonemizer(dictionary));
    return loading;
  };
}
export type Phonemizers = ReturnType<typeof createPhonemizers>;

export async function loadPhonemizer(dictionary: PhonemeDictionary): Promise<Phonemizer> {
  const json = async (name: string): Promise<unknown> => JSON.parse(await readFile(join(DATA_DIR, name), "utf8"));
  const [rules, model, gold, silver, manifest, weights] = await Promise.all([
    json("spacy-tokenizer.json"), json("tagger.json"), json(`${dictionary}_gold.json`), json(`${dictionary}_silver.json`),
    json(`bart-${dictionary}.json`), Bun.file(join(DATA_DIR, `bart-${dictionary}.bin`)).arrayBuffer(),
  ]);
  const tokenize = createTokenizer(rules);
  const tag = createTagger(model);
  const guess = createBart(manifest, new Float32Array(weights));
  let guessed: string[] = [];
  const speak = createG2P({
    lexicon: new Lexicon({ gold, silver, british: dictionary === "gb" }),
    // A word no dictionary holds is guessed by misaki's small network, so it is worth checking by ear.
    fallback: word => {
      guessed.push(word);
      return guess(word);
    },
  });
  return text => {
    guessed = [];
    const words = tokenize(normalize(text));
    const tags = tag(words.map(word => word.text));
    const { tokens } = speak(words.map((word, i) => ({ ...word, tag: tags[i]! })));
    return {
      tokens: tokens.map(token => ({
        text: token.text, phonemes: token.phonemes ?? "", tag: token.tag ?? "", space: Boolean(token.whitespace),
      })),
      guessed: [...new Set(guessed)],
    };
  };
}
