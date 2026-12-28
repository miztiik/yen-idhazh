/** How many headlines in the window hold every topic word, and which sentence says so? */
import { inWindow, type TimeWindow } from "./parse-time-window";
import { headlineStems, stemWord, type Word } from "./split-words";

/** One published story. An item id is unique only within its day. */
export interface StoryRef {
  date: string;
  item_id: string;
}

export interface HeadlineEntry extends StoryRef {
  title: string;
}

export interface HeadlineCount {
  count: number;
  /** Newest day first. */
  matches: StoryRef[];
  /** Written by code, so a model never states a count. */
  sentence: string;
}

const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const nameList = new Intl.ListFormat("en-GB", { type: "conjunction" });

export function countHeadlineMatches(
  topic: readonly Word[], entries: readonly HeadlineEntry[], window: TimeWindow | null,
): HeadlineCount {
  const wanted = new Map(topic.map(word => [stemWord(word.text), word.written]));
  const matches = entries
    .filter(entry => inWindow(entry.date, window))
    .filter(entry => {
      const held = headlineStems(entry.title);
      return [...wanted.keys()].every(stem => held.has(stem));
    })
    .sort((a, b) => b.date.localeCompare(a.date) || a.item_id.localeCompare(b.item_id))
    .map(({ date, item_id }) => ({ date, item_id }));
  return { count: matches.length, matches, sentence: writeSentence(matches.length, [...wanted.values()], window) };
}

function writeSentence(count: number, words: string[], window: TimeWindow | null): string {
  if (!window) return "Those dates are outside what this page can search.";
  const day = (date: string) => longDate.format(new Date(`${date}T00:00:00Z`));
  const when = window.from === window.to
    ? `on ${day(window.from)} (UTC)`
    : `from ${day(window.from)} to ${day(window.to)} (UTC)`;
  const headlines = count === 1 ? "1 headline" : `${count} headlines`;
  if (words.length === 0) {
    return `There ${count === 1 ? "is" : "are"} ${count === 0 ? "no headlines" : headlines} ${when}.`;
  }
  const named = words.length === 1 ? words[0] : `${words.length === 2 ? "both" : "all of"} ${nameList.format(words)}`;
  return count === 0
    ? `No headline ${when} mentions ${named}.`
    : `${headlines} ${when} ${count === 1 ? "mentions" : "mention"} ${named}.`;
}
