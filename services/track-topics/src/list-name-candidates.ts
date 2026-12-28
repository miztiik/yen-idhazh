/** Which phrases from a topic's headlines could name it, best first? */
import nlp from "compromise";
import { ACRONYM, FUNCTION_WORDS, plainWord } from "./check-generated-text";
import { distinctKeywords } from "./label-story-topic";
import { ENGLISH_STOP_WORDS } from "./list-stop-words";

type Term = { text: string; post: string; tags: string[] };

// Punctuation that ends a phrase; a hyphen inside a word, as in "all-out", does not.
const ENDS_PHRASE = /[,;:.!?|()[\]{}"\u201c\u201d\u2013\u2014]|\s-/u;
const NOT_NOMINAL = ["Pronoun", "Determiner", "QuestionWord", "Value", "Date"];
const NAMES = ["Place", "Organization", "Acronym"];

const isNominal = (term: Term) => term.tags.some(tag => tag === "Noun" || tag === "Adjective")
  && !term.tags.some(tag => NOT_NOMINAL.includes(tag));
const isLink = (term: Term) => term.text.toLowerCase() === "of";
// A headline's first capital says nothing about a name, so only a known place or organisation counts there.
const isName = (term: Term, first: boolean) => term.tags.some(tag => NAMES.includes(tag)
  || (!first && (tag === "ProperNoun" || tag === "Person")));

type Run = { terms: Term[]; first: boolean };

/** Runs of nominal words, "of" joining two of them, that no punctuation breaks. */
function nounRuns(headline: string): Run[] {
  const runs: Run[] = [];
  // Headlines drop their articles, and compromise reads a first word without one as a command.
  const [, ...terms] = (nlp(`The ${headline}`).json() as { terms: Term[] }[]).flatMap(sentence => sentence.terms);
  let run: Term[] = [], start = 0;
  const close = () => {
    if (run.length > 0) runs.push({ terms: run, first: start === 0 });
    run = [];
  };
  for (const [index, term] of terms.entries()) {
    const next = terms[index + 1];
    if (isNominal(term) || (isLink(term) && run.length > 0 && next !== undefined && isNominal(next))) {
      if (run.length === 0) start = index;
      run.push(term);
    } else close();
    if (ENDS_PHRASE.test(term.post)) close();
  }
  close();
  return runs;
}

const joinTerms = (terms: readonly Term[]) => terms.reduce((phrase, term, index) =>
  index === 0 ? term.text : `${phrase}${terms[index - 1]!.post === "-" ? "-" : " "}${term.text}`, "")
  .replace(/['\u2019]s$/u, "");

/**
 * Every phrase of at most `maxWords` words that a headline's noun runs hold, each ending on a noun. A single word must
 * end its run, as a head noun does, or be a name, so "nuclear" in "nuclear sites" is no phrase of its own.
 */
function phrasesIn(headline: string, maxWords: number): string[] {
  return nounRuns(headline).flatMap(({ terms, first }) => terms.flatMap((head, start) => {
    if (isLink(head)) return [];
    const reach = terms.slice(start, start + maxWords);
    return reach.flatMap((last, length) => {
      const single = length === 0 && start < terms.length - 1 && !isName(last, first && start === 0);
      return !isLink(last) && last.tags.includes("Noun") && !single ? [joinTerms(reach.slice(0, length + 1))] : [];
    });
  })).filter(phrase => phrase.split(" ").some(word => ACRONYM.test(word) || !ENGLISH_STOP_WORDS.has(word.toLowerCase())));
}

const phraseKey = (phrase: string) => phrase.split(" ").map(word => plainWord(word).replace(/(?<=..)s$/u, "")).join(" ");

/** Each word's first letter raised, unless the word already has a capital, as "iPhone" does. */
export function titleCase(phrase: string): string {
  return phrase.split(" ").map((word, index) => /\p{Lu}/u.test(word) || (index > 0 && FUNCTION_WORDS.has(word))
    ? word : word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
}

export function listNameCandidates(input: {
  /** Each story cluster's headlines. */
  clusters: readonly (readonly string[])[];
  /** Neighbouring topics' headlines. */
  contrast: readonly string[];
  maxWords: number;
  /** Story clusters that must hold a phrase. */
  support: number;
  limit: number;
}): string[] {
  const held = new Map<string, { clusters: number; words: number; surfaces: Map<string, number> }>();
  for (const headlines of input.clusters) {
    const seen = new Set<string>();
    for (const surface of headlines.flatMap(headline => phrasesIn(headline, input.maxWords))) {
      const key = phraseKey(surface);
      const entry = held.get(key) ?? { clusters: 0, words: surface.split(" ").length, surfaces: new Map() };
      if (!seen.has(key)) entry.clusters++;
      seen.add(key);
      entry.surfaces.set(surface, (entry.surfaces.get(surface) ?? 0) + 1);
      held.set(key, entry);
    }
  }
  const beside = new Map<string, number>();
  for (const headline of input.contrast) {
    for (const key of new Set(phrasesIn(headline, input.maxWords).map(phraseKey))) beside.set(key, (beside.get(key) ?? 0) + 1);
  }
  const needed = Math.max(1, Math.min(input.support, input.clusters.length));
  // A phrase as common next door as here cannot name this topic.
  const scored = [...held].flatMap(([key, entry]) => {
    const score = entry.clusters / input.clusters.length - (beside.get(key) ?? 0) / Math.max(1, input.contrast.length);
    return entry.clusters >= needed && score > 0 ? [{ key, score, ...entry }] : [];
  });
  // A longer phrase goes first only when it is at least half as common as the commonest single word.
  const commonest = Math.max(0, ...scored.filter(row => row.words === 1).map(row => row.clusters));
  const tier = (row: (typeof scored)[number]) => row.words > 1 && row.clusters * 2 >= commonest ? 0 : 1;
  scored.sort((a, b) => tier(a) - tier(b) || b.score - a.score || b.words - a.words || a.key.localeCompare(b.key));
  const written = (surfaces: Map<string, number>) => [...surfaces].sort((a, b) => b[1] - a[1])[0]![0];
  return distinctKeywords(scored.map(row => ({ term: titleCase(written(row.surfaces)) })))
    .slice(0, input.limit).map(row => row.term);
}
