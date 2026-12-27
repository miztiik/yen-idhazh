/** How many days does an event's own rhythm of reports take to fade? */
import { storiesOfEvent, type TopicTree } from "./declare-topic-tree";

export function measureJoinTauDays(tree: TopicTree, eventId: string): number {
  const times = storiesOfEvent(tree, eventId).filter(story => story.contributes).map(story => Date.parse(story.created_at));
  const gaps = times.slice(1).map((time, index) => (time - times[index]!) / 86_400_000).sort((a, b) => a - b);
  const median = gaps.length === 0 ? 1 : gaps[Math.floor(gaps.length / 2)]!;
  return Math.min(30, Math.max(1, 3 * median));
}
