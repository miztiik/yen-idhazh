/** Which sentence-sized runs of phoneme ids and tag ids does a model read? */
import type { PhonemeToken } from "./phonemize-text";

export type Vocabulary = { ids: Record<string, number>; tags?: Record<string, number> };
export type SpeechChunk = { ids: number[]; tags: number[] };

// spaCy tags . ! ? as "." and the closing quote or bracket after them belongs to the same sentence.
const SENTENCE_END_TAG = ".";
const CLOSING_TAGS = new Set(["''", "-RRB-"]);
// Comma, semicolon, colon, em dash and ellipsis.
const CLAUSE_END = /^[,;:\u2014\u2026]+$/u;

function splitSentences(tokens: readonly PhonemeToken[]): PhonemeToken[][] {
  const sentences: PhonemeToken[][] = [];
  let current: PhonemeToken[] = [];
  let ended = false;
  for (const token of tokens) {
    if (ended && !CLOSING_TAGS.has(token.tag)) {
      sentences.push(current);
      current = [];
      ended = false;
    }
    current.push(token);
    ended ||= token.tag === SENTENCE_END_TAG;
  }
  if (current.length) sentences.push(current);
  return sentences;
}

// Ids and tags are built together so every phoneme keeps its word's tag.
function encode(tokens: readonly PhonemeToken[], vocabulary: Vocabulary): SpeechChunk {
  const space = vocabulary.ids[" "]!;
  const pairs: [number, number][] = [];
  for (const token of tokens) {
    for (const symbol of token.phonemes) {
      const id = vocabulary.ids[symbol];
      if (id !== undefined) pairs.push([id, vocabulary.tags?.[token.tag] ?? 0]);
    }
    if (token.space) pairs.push([space, vocabulary.tags?.["<sp>"] ?? 0]);
  }
  let start = 0;
  let end = pairs.length;
  while (start < end && pairs[start]![0] === space) start++;
  while (end > start && pairs[end - 1]![0] === space) end--;
  const body = pairs.slice(start, end);
  return { ids: [0, ...body.map(pair => pair[0]), 0], tags: [0, ...body.map(pair => pair[1]), 0] };
}

const phonemeCount = (tokens: readonly PhonemeToken[], vocabulary: Vocabulary) => encode(tokens, vocabulary).ids.length - 2;

// A sentence past the model's window is cut after its last clause mark that fits, else after its last word that fits.
function fitSentence(sentence: PhonemeToken[], vocabulary: Vocabulary, limit: number): PhonemeToken[][] {
  const groups: PhonemeToken[][] = [];
  let rest = sentence;
  while (rest.length > 1 && phonemeCount(rest, vocabulary) > limit) {
    let fits = 1;
    while (fits < rest.length && phonemeCount(rest.slice(0, fits + 1), vocabulary) <= limit) fits++;
    let cut = fits;
    for (let i = fits - 1; i >= 0; i--) {
      if (CLAUSE_END.test(rest[i]!.phonemes)) {
        cut = i + 1;
        break;
      }
    }
    groups.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  groups.push(rest);
  return groups;
}

// Kokoro garbles very short inputs, so a sentence below the minimum is read with its neighbour when both fit.
function joinShort(sentences: PhonemeToken[][], vocabulary: Vocabulary, minimum: number, limit: number): PhonemeToken[][] {
  const short = (group: PhonemeToken[]) => phonemeCount(group, vocabulary) < minimum;
  const groups: PhonemeToken[][] = [];
  for (const sentence of sentences) {
    const last = groups.at(-1);
    if (last && (short(last) || short(sentence)) && phonemeCount([...last, ...sentence], vocabulary) <= limit) {
      last.push(...sentence);
    } else {
      groups.push([...sentence]);
    }
  }
  return groups;
}

export function encodeChunks(
  tokens: readonly PhonemeToken[], vocabulary: Vocabulary, limit: number, minimum = 0,
): SpeechChunk[] {
  return joinShort(splitSentences(tokens), vocabulary, minimum, limit)
    .flatMap(sentence => fitSentence(sentence, vocabulary, limit))
    .map(group => encode(group, vocabulary))
    .filter(chunk => chunk.ids.length > 2);
}
