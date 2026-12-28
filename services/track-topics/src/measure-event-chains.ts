/** How long do events chain across days, and how many of them hold the same headline on different days? */
import { storyTime } from "./read-story-document";
import type { TopicMap } from "./declare-topic-contracts";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
// A headline needs this many words left before a repeat of it means anything.
const HEADLINE_WORDS = 3;
const DATE_WORDS = /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|monday|tuesday|wednesday|thursday|friday|saturday|sunday|today|yesterday|tonight)\b/gu;

/** A headline without its figures and date words, which is all that changes in a templated daily report. */
export function headlineShape(title: string): string {
  return title.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/\d+(?:st|nd|rd|th)?/gu, " ").replace(DATE_WORDS, " ").replace(/[^\p{L}]+/gu, " ").trim();
}

const dayOf = (time: number) => Math.floor(time / DAY_MS);

/** UTC days from the first of these instants to the last, both counted. */
export const eventDays = (times: readonly number[]) => dayOf(Math.max(...times)) - dayOf(Math.min(...times)) + 1;

export function measureEventChains(map: Pick<TopicMap, "events" | "story_groups" | "stories">, joinWindowHours: number) {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const groups = new Map(map.story_groups.map(group => [group.group_id, group]));
  let multi_day_events = 0, events_longer_than_join_window = 0, longest_event_days = 0, repeated_headline_events = 0;
  for (const event of map.events) {
    const times = event.story_ids.map(id => storyTime(stories.get(id)!));
    const first = Math.min(...times), last = Math.max(...times);
    const days = eventDays(times);
    if (days >= 2) multi_day_events++;
    if (last - first > joinWindowHours * HOUR_MS) events_longer_than_join_window++;
    longest_event_days = Math.max(longest_event_days, days);
    const seen = new Map<string, number>();
    const repeated = event.group_ids.some(id => {
      const central = stories.get(groups.get(id)!.central_story_id)!;
      const shape = headlineShape(central.title);
      if (shape.split(" ").length < HEADLINE_WORDS) return false;
      const day = dayOf(storyTime(central));
      const earlier = seen.get(shape);
      seen.set(shape, earlier ?? day);
      return earlier !== undefined && earlier !== day;
    });
    if (repeated) repeated_headline_events++;
  }
  return { multi_day_events, events_longer_than_join_window, longest_event_days, repeated_headline_events };
}
export type EventChains = ReturnType<typeof measureEventChains>;
