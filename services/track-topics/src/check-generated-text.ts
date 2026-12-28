/** Does model-written text state only figures and claims its source text supports? */
import type { Score } from "./score-faithfulness";
import { splitSentences } from "./split-sentences";

// A name may use these without a story saying so; "may", "will", "us" and "who" are not here, as each can be a name.
export const FUNCTION_WORDS: ReadonlySet<string> = new Set(
  "a an and against amid as at between by for from in into of on or over the to under versus vs with".split(" "));
const WORD = /[\p{L}\p{M}\p{N}]+(?:['\u2019.][\p{L}\p{M}\p{N}]+)*/gu;
export const ACRONYM = /^(?:\p{Lu}\.?){2,}$/u;

export const wordsIn = (text: string): string[] => text.normalize("NFKC").match(WORD) ?? [];

/** A word in lowercase without its possessive, apostrophes or initials' dots. */
export const plainWord = (word: string) => word.toLowerCase().replace(/['\u2019]s$/u, "").replace(/['\u2019.]/gu, "");

/** The spellings a word may stand for once a plural or tense ending comes off. */
function wordForms(word: string): string[] {
  const plain = plainWord(word);
  const forms = [plain];
  if (plain.length > 4 && plain.endsWith("ies")) forms.push(`${plain.slice(0, -3)}y`);
  if (/(?:s|x|z|ch|sh|o)es$/u.test(plain)) forms.push(plain.slice(0, -2));
  if (plain.length > 3 && plain.endsWith("s") && !plain.endsWith("ss")) forms.push(plain.slice(0, -1));
  for (const base of [/^(.{3,})ing$/u.exec(plain)?.[1], /^(.{3,})ed$/u.exec(plain)?.[1]]) {
    if (base === undefined) continue;
    forms.push(base, `${base}e`);
    if (/([bdgmnprt])\1$/u.test(base)) forms.push(base.slice(0, -1));
  }
  return forms;
}

/**
 * A check for a word that fewer than `support` story clusters use, so no one page's words can name a topic. An acronym
 * counts only where a story capitalizes it: "US" is not the pronoun "us".
 */
export function findsUnsupportedWords(clusters: readonly (readonly string[])[], support: number) {
  const used = clusters.map(texts => {
    const all = new Set<string>(), capitalized = new Set<string>();
    for (const word of texts.flatMap(wordsIn)) {
      for (const form of wordForms(word)) {
        all.add(form);
        if (/^\p{Lu}/u.test(word)) capitalized.add(form);
      }
    }
    return { all, capitalized };
  });
  const needed = Math.max(1, Math.min(support, clusters.length));
  return (text: string) => wordsIn(text).some(word => {
    if (FUNCTION_WORDS.has(word.toLowerCase())) return false;
    const forms = wordForms(word);
    const spelled = ACRONYM.test(word) ? used.map(cluster => cluster.capitalized) : used.map(cluster => cluster.all);
    return spelled.filter(words => forms.some(form => words.has(form))).length < needed;
  });
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const MONTH = `(?:${[...MONTHS, ...MONTHS.map(month => month.slice(0, 3))].join("|")})\\.?`;
const MONTH_THEN_DAYS = new RegExp(`\\b(${MONTH}) (\\d{1,2}) ?[-\\u2013] ?(\\d{1,2})\\b`, "giu");
const DAYS_THEN_MONTH = new RegExp(`\\b(\\d{1,2}) ?[-\\u2013] ?(\\d{1,2}) (${MONTH})`, "giu");

function numbersIn(text: string): string[] {
  return (text.match(/\d+(?:[.,]\d+)*/gu) ?? []).map(number => number.replaceAll(",", ""));
}

/** The ways a source's own day may be written, whose digits therefore add no fact. */
function writtenDay(date: string): RegExp {
  const [year, month, day] = date.split("-").map(Number) as [number, number, number];
  const name = `(?:${MONTHS[month - 1]}|${MONTHS[month - 1]!.slice(0, 3)}\\.?)`;
  const dayOfMonth = `0?${day}(?:st|nd|rd|th)?`;
  return new RegExp(`\\b(?:${date}|${name} ${dayOfMonth}(?:, ${year})?|${dayOfMonth} ${name}(?:,? ${year})?)\\b`, "giu");
}

/** Text cut to a length without splitting a word, so a check never reads half a figure as one. */
export function clipAtWord(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const cut = text.slice(0, limit + 1);
  const space = cut.lastIndexOf(" ");
  return space > 0 ? cut.slice(0, space) : text.slice(0, limit);
}

/** A check for figures that neither the facts' words nor their days state. */
export function findsNewNumbers(facts: readonly string[], dates: readonly string[]) {
  const known = new Set(facts.flatMap(numbersIn));
  // Whole dates go before bare years, so no date is left half removed.
  const forms = [
    ...[...new Set(dates)].map(writtenDay),
    ...[...new Set(dates.map(date => date.slice(0, 4)))].map(year => new RegExp(`\\b${year}\\b`, "gu")),
  ];
  return (text: string) => {
    const spread = text.replace(MONTH_THEN_DAYS, "$1 $2 $1 $3").replace(DAYS_THEN_MONTH, "$1 $3 $2 $3");
    return numbersIn(forms.reduce((rest, form) => rest.replace(form, " "), spread)).some(number => !known.has(number));
  };
}

/** A text is only as supported as its weakest sentence, read against everything it merged. */
export async function weakestSupport(text: string, premise: string, score: Score, signal: AbortSignal) {
  let weakest: number | null = null;
  for (const sentence of splitSentences(text)) {
    const value = await score(premise, sentence, signal);
    if (value !== null && (weakest === null || value < weakest)) weakest = value;
  }
  return weakest;
}
