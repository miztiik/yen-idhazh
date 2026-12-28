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
const SPELLED = ("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen "
  + "sixteen seventeen eighteen nineteen twenty").split(" ");
const CURRENCY_WORDS = new Set("rs inr usd".split(" "));
const MAGNITUDES = new Set("million millions billion billions trillion trillions crore crores lakh lakhs cr bn mn"
  .split(" "));
// A number keeps its inner separators and any currency sign before it: "$12.93", "2,99,900", "1980s".
const TOKEN = /(?:[$\u00a3\u20ac\u20b9\u00a5]\s?)?\p{N}+(?:[.,:]\p{N}+)*\p{L}*|[\p{L}\p{N}]+/gu;
const FIGURE = /^\p{N}+(?:[.,:]\p{N}+)*(?:st|nd|rd|th|s)?$/u;
const YEAR = /^(?:19|20)\d\d$/u;

/** A headline as the series rule reads it. */
export type Headline = {
  publisher: string;
  day: string;
  /** Lower case and unaccented, without possessives or currency signs, each number written one way. */
  words: readonly string[];
  /** The words left once numbers and dates are set aside. */
  shape: readonly string[];
  /** Its counts and dates, sorted, never money; "today" reads as the story's own day. */
  figures: readonly string[];
  /** The figures that count or measure something: no date or year. */
  counts: readonly string[];
  /** Whether it names its day: a date, a weekday or "today". */
  dated: boolean;
};

/** "ten" reads as "10", "12,000" as "12000" and "5.50" as "5.5". */
function spellNumber(word: string): string {
  const spelled = SPELLED.indexOf(word);
  if (spelled >= 0) return String(spelled + 1);
  if (!/^\p{N}/u.test(word)) return word;
  return word.replace(/,(?=\d{2,3}(?!\d))/g, "").replace(/\.0+(?!\d)/, "").replace(/(\.\d*[1-9])0+(?!\d)/, "$1");
}

export function readHeadline(story: Pick<Story, "title" | "source_name" | "date">): Headline {
  const text = unaccent(story.title).toLowerCase().replace(/['\u2019]s(?![\p{L}\p{N}])/gu, "");
  const tokens = text.match(TOKEN) ?? [];
  const written = tokens.map(token => token.replace(/^[^\p{L}\p{N}]+/u, ""));
  const words = written.map(spellNumber);
  const priced = tokens.map((token, at) => token !== written[at]);
  const isNumber = (at: number) => /^\p{N}/u.test(written[at] ?? "");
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
    } else if (FIGURE.test(word) || priced[at]!) {
      // A year, or a number beside a month, is part of a date.
      if (isMonth(at - 1) || isMonth(at + 1) || YEAR.test(word)) figures.push(word);
      else if (!isMoney(at)) {
        figures.push(word);
        counts.push(word);
      }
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

function namesSeries(words: readonly string[], rule: SeriesRule): boolean {
  const text = ` ${words.join(" ")} `;
  return rule.series_words.some(term => text.includes(` ${term} `));
}

function commonStart(a: readonly string[], b: readonly string[]): readonly string[] {
  const end = a.findIndex((word, at) => word !== b[at]);
  return end < 0 ? a : a.slice(0, end);
}

/**
 * One publisher, another day, other counts or dates, both headlines naming a series and neither a casualty, plus one
 * of: the same words apart from those; two dated headlines whose shared opening names the series; or the same number
 * of new counts in much the same words.
 */
export function areSeriesEditions(a: Headline, b: Headline, rule: SeriesRule): boolean {
  if (a.publisher !== b.publisher || a.day === b.day || same(a.words, b.words) || same(a.figures, b.figures)) return false;
  // Any other headline that comes back with new figures, such as a rising case count, is a developing story.
  if (!namesSeries(a.words, rule) || !namesSeries(b.words, rule)) return false;
  if ([...a.words, ...b.words].some(word => rule.casualty_words.includes(word))) return false;
  if (same(a.shape, b.shape)) return true;
  const opening = commonStart(a.shape, b.shape);
  if (a.dated && b.dated && opening.length >= rule.lead_words && namesSeries(opening, rule)) return true;
  return a.counts.length > 0 && a.counts.length === b.counts.length && !same(a.counts, b.counts)
    && jaccard(a.shape, b.shape) >= rule.headline_overlap;
}
