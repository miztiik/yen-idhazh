/** Which words does a question or a headline hold, in a form that can be compared? */
import { stemmer } from "stemmer";

export interface Word {
  /** Lower case, without a possessive ending, accents, apostrophes or abbreviation dots. */
  text: string;
  /** As written, without a possessive ending. */
  written: string;
  /** Capitals inside mixed-case text, so "US" is never read as "us". */
  acronym: boolean;
}

const segmenter = new Intl.Segmenter("en", { granularity: "word" });
// Safari's segmenter does not call a bare number a word, so a letter or a digit decides instead.
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const DOTTED_ABBREVIATION = /^(?:\p{L}\.)+\p{L}?$/u;

export function splitWords(text: string): Word[] {
  const mixedCase = /\p{Ll}/u.test(text);
  return Array.from(segmenter.segment(text), part => part.segment)
    .filter(segment => LETTER_OR_DIGIT.test(segment))
    .map(segment => {
      const written = segment.replace(/['\u2019]s$/iu, "");
      const dotted = DOTTED_ABBREVIATION.test(written);
      const letters = dotted ? written.replaceAll(".", "") : written;
      return {
        text: letters.normalize("NFKD").replace(/[\p{M}'\u2019]/gu, "").toLowerCase(),
        written,
        acronym: mixedCase && (dotted || /^\p{Lu}{2,}$/u.test(written)),
      };
    });
}

/** The stem a word shares with its other forms: "tariffs" and "tariff" are one word. */
export function stemWord(text: string): string {
  return stemmer(text);
}

export function headlineStems(title: string): Set<string> {
  return new Set(splitWords(title).map(word => stemWord(word.text)));
}

/** The stems of the words that say something: not stop words, and three letters or more, or a number. */
export function contentStems(text: string, stop: ReadonlySet<string>): Set<string> {
  return new Set(splitWords(text)
    .filter(word => !stop.has(word.text) && (word.text.length > 2 || /\d/u.test(word.text)))
    .map(word => stemWord(word.text)));
}

/** How much two texts say the same thing: the share of their words they hold in common. */
export const overlap = (a: ReadonlySet<string>, b: ReadonlySet<string>) => {
  const shared = [...a].filter(word => b.has(word)).length;
  return shared === 0 ? 0 : shared / (a.size + b.size - shared);
};
