/** How active is each event the tree holds, given its contributions and its own reporting rhythm? */
import { storiesOfEvent, type TopicTree } from "./declare-topic-tree";
import type { TreeSettings } from "./declare-tree-settings";

const DAY_MS = 86_400_000;
// Report days are whole days, so a tree with no rhythm yet takes the shortest gap there can be.
const SHORTEST_GAP_DAYS = 1;

export type EventActivity = {
  /** The sum over contributions of exp(-age / tau). */
  activity: number;
  tau_days: number;
  /** Days since the newest report, copies counted. */
  silence_days: number;
  /** The newest published UTC day among its stories; null without any. */
  last_day: string | null;
};

export type FadingSettings = Pick<TreeSettings, "tau_median_multiple" | "tau_prior_gaps" | "tau_min_days" | "tau_max_days">;

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Days between the UTC days on which contributions were first accepted: many outlets in one day are one report day. */
function reportGaps(acceptedAt: readonly string[]): number[] {
  const days = [...new Set(acceptedAt.map(at => Math.floor(Date.parse(at) / DAY_MS)))].sort((a, b) => a - b);
  return days.slice(1).map((day, index) => day - days[index]!);
}

export function measureEventActivity(tree: TopicTree, now: number, settings: FadingSettings): Map<string, EventActivity> {
  const events = [...tree.events.values()].map(event => {
    const stories = storiesOfEvent(tree, event.id);
    const contributions = stories.filter(story => story.contributes).map(story => story.created_at);
    return { event, stories, contributions, gaps: reportGaps(contributions) };
  });
  const medians = events.filter(row => row.gaps.length > 0).map(row => median(row.gaps));
  const corpus = medians.length > 0 ? median(medians) : SHORTEST_GAP_DAYS;
  const { tau_median_multiple, tau_prior_gaps, tau_min_days, tau_max_days } = settings;
  return new Map(events.map(({ event, stories, contributions, gaps }) => {
    // An event with few gaps leans on the corpus median.
    const gap = gaps.length === 0 ? corpus
      : (gaps.length * median(gaps) + tau_prior_gaps * corpus) / (gaps.length + tau_prior_gaps);
    const tau = Math.min(tau_max_days, Math.max(tau_min_days, tau_median_multiple * gap));
    const activity = contributions.reduce((sum, at) => sum + Math.exp(-Math.max(0, now - Date.parse(at)) / DAY_MS / tau), 0);
    const newest = stories.map(story => story.published_at).sort().at(-1) ?? event.last_report_at;
    const last_day = stories.map(story => story.day).sort().at(-1) ?? null;
    return [event.id, {
      activity, tau_days: tau, silence_days: Math.max(0, now - Date.parse(newest)) / DAY_MS, last_day,
    }];
  }));
}
