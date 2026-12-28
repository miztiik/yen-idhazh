/** Are two stories two editions of one recurring series, such as a daily price column? */
import { unaccent } from "./compare-written-names";
import type { Story } from "./declare-topic-contracts";
import type { TrackTopicsSettings } from "./declare-topic-settings";
import { publisherName } from "./strip-publisher-name";

export type SeriesRule = NonNullable<TrackTopicsSettings["events"]["series"]>;

const WEEKDAYS = new Set("monday tuesday wednesday thursday friday saturday sunday".split(" "));
const MONTHS = new Set(("january february march april may june july august september october november december "
  + "jan feb mar apr jun jul aug sep sept oct nov dec").split(" "));
const RELATIVE_DAYS = new Set("today tonight yesterday tomorrow".split(" "));
const NUMBER_WORDS = new Set(("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
  + "sixteen seventeen eighteen nineteen twenty").split(" "));
const CURRENCY_WORDS = new Set("rs inr usd".split(" "));
const MAGNITUDES = new Set("million billion trillion crore lakh bn mn".split(" "));
// A number keeps its inner separators and any currency sign before it: "$12.93", "2,99,900", "1980s".
const TOKEN = /(?:[$\u00a3\u20ac\u20b9\u00a5]\s?)?\p{N}+(?:[.,:]\p{N}+)*\p{L}*|[\p{L}\p{N}]+/gu;
const FIGURE = /^\p{N}+(?:[.,:]\p{N}+)*(?:st|nd|rd|th|s)?$/u;
const YEAR = /^(?:19|20)\d\d$/u;

/** A headline as the series rule reads it. */
export type Headline = {
  publisher: string;
  day: string;
  /** Lower case and unaccented, without possessives or currency signs. */
  words: readonly string[];
  /** The words left once figures and dates are set aside. */
  shape: readonly string[];
  /** Its figures and dates, sorted; "today" reads as the story's own day. */
  figures: readonly string[];
  /** The figures that count or measure something: no date, year or sum of money. */
  counts: readonly string[];
  /** Whether it names its day: a date, a weekday or "today". */
  dated: boolean;
};

export function readHeadline(story: Pick<Story, "title" | "source_name" | "date">): Headline {
  const text = unaccent(story.title).toLowerCase().replace(/['\u2019]s(?![\p{L}\p{N}])/gu, "");
  const tokens = text.match(TOKEN) ?? [];
  const words = tokens.map(token => token.replace(/^[^\p{L}\p{N}]+/u, ""));
  const priced = tokens.map((token, at) => token !== words[at]);
  const isNumber = (at: number) => /^\p{N}/u.test(words[at] ?? "");
  const isMonth = (at: number) => MONTHS.has(words[at] ?? "") && (isNumber(at - 1) || isNumber(at + 1));
  const isMoney = (at: number) => priced[at]! || CURRENCY_WORDS.has(words[at - 1] ?? "")
    || MAGNITUDES.has(words[at + 1] ?? "") || /(?:bn|mn)$/u.test(words[at]!);
  const shape: string[] = [], figures: string[] = [], counts: string[] = [];
  let dated = false;
  words.forEach((word, at) => {
    if (RELATIVE_DAYS.has(word)) {
      figures.push(story.date);
      dated = true;
    } else if (isMonth(at) || WEEKDAYS.has(word)) {
      figures.push(word);
      dated = true;
    } else if (FIGURE.test(word) || NUMBER_WORDS.has(word) || priced[at]!) {
      figures.push(word);
      // A number beside a month is part of the date.
      if (!isMonth(at - 1) && !isMonth(at + 1) && !isMoney(at) && !YEAR.test(word)) counts.push(word);
    } else shape.push(word);
  });
  return {
    publisher: publisherName(story.source_name).toLowerCase(), day: story.date, words, shape,
    figures: figures.sort(), counts: counts.sort(), dated,
  };
}

const same = (a: readonly string[], b: readonly string[]) => a.join(" ") === b.join(" ");

function jaccard(a: readonly string[], b: readonly string[]): number {
  const [left, right] = [new Set(a), new Set(b)];
  const both = [...left].filter(word => right.has(word)).length;
  return both / Math.max(1, left.size + right.size - both);
}

/**
 * One publisher, another day, other figures or dates and no casualty word, plus one of: the same words apart from
 * those; two dated headlines that open alike; or the same number of new counts in much the same words.
 */
export function areSeriesEditions(a: Headline, b: Headline, rule: SeriesRule): boolean {
  if (a.publisher !== b.publisher || a.day === b.day || same(a.words, b.words) || same(a.figures, b.figures)) return false;
  // A developing disaster keeps its headline while its figures move.
  if ([...a.words, ...b.words].some(word => rule.casualty_words.includes(word))) return false;
  if (same(a.shape, b.shape)) return true;
  const opening = a.shape.slice(0, rule.lead_words);
  if (a.dated && b.dated && opening.length === rule.lead_words && same(opening, b.shape.slice(0, rule.lead_words))) {
    return true;
  }
  return a.counts.length > 0 && a.counts.length === b.counts.length && !same(a.counts, b.counts)
    && jaccard(a.shape, b.shape) >= rule.headline_overlap;
}
