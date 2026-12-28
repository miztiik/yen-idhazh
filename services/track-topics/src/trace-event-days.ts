/** How active was one event at the end of each view day, and which state did it hold? */
import type { TreeSettings } from "./declare-tree-settings";
import { nextEventState, type EventState, type StateSettings } from "./set-event-state";

const DAY_MS = 86_400_000;

export type TracedStory = { day: string; created_at: string; published_at: string; contributes: boolean };

export type EventTrace = { activity: (number | null)[]; states: { from: string; state: EventState }[] };

/**
 * Activity is replayed with the event's fading time as it stands now, so the line has one scale. The states are
 * replayed from the run's rule, and the last day takes the state the tree holds.
 */
export function traceEventDays(input: {
  stories: readonly TracedStory[];
  tau_days: number;
  days: readonly string[];
  /** Instant the tree was read, so the newest day is measured no later than that. */
  read_at: string;
  window_days: number;
  state: EventState | null;
  settings: StateSettings & Pick<TreeSettings, "view_days">;
}): EventTrace {
  const { stories, days, tau_days, settings } = input;
  const readAt = Date.parse(input.read_at);
  const accepted = stories.map(story => ({
    ...story, at: Date.parse(story.created_at), published: Date.parse(story.published_at), date: Date.parse(story.day),
  }));
  const first = Math.min(...accepted.map(story => story.date));
  // One view's length of warm-up is enough for a state to settle before the first day drawn.
  const start = Math.max(first, Date.parse(days[0]!) - settings.view_days * DAY_MS);
  const activity: (number | null)[] = [];
  const states: EventTrace["states"] = [];
  let state: EventState | null = null;
  for (let day = Math.min(start, Date.parse(days[0]!)); day <= Date.parse(days.at(-1)!); day += DAY_MS) {
    const end = Math.min(day + DAY_MS, readAt);
    const held = accepted.filter(story => story.at <= end);
    const date = new Date(day).toISOString().slice(0, 10);
    if (held.length === 0) {
      if (date >= days[0]!) activity.push(null);
      continue;
    }
    const value = held.filter(story => story.contributes)
      .reduce((sum, story) => sum + Math.exp(-(end - story.at) / DAY_MS / tau_days), 0);
    state = nextEventState(state, {
      activity: value, tau_days, last_day: null,
      silence_days: Math.max(0, end - Math.max(...held.map(story => story.published))) / DAY_MS,
    }, settings, held.some(story => story.date >= day - (input.window_days - 1) * DAY_MS));
    if (date < days[0]!) continue;
    activity.push(Math.round(value * 1000) / 1000);
    if (states.at(-1)?.state !== state) states.push({ from: date, state });
  }
  const last = states.at(-1);
  if (input.state !== null && last !== undefined && last.state !== input.state) {
    const today = days.at(-1)!;
    if (last.from === today) last.state = input.state;
    else states.push({ from: today, state: input.state });
  }
  return { activity, states };
}
