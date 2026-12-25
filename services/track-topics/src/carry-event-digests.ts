/** Which saved event digests still describe an event exactly, so it needs no new one? */
import type { StoryEvent } from "./declare-topic-contracts";

/** A digest is kept while the event gained no report and every report it read is still in the window. */
export function carryEventDigests(events: readonly StoryEvent[], saved: readonly StoryEvent[]): StoryEvent[] {
  const savedByStory = new Map(saved.flatMap(event => event.story_ids.map(id => [id, event] as const)));
  return events.map(event => {
    const before = savedByStory.get(event.story_ids[0]!);
    const digest = before?.digest ?? null;
    if (before === undefined || digest === null) return event;
    const seen = new Set(before.story_ids);
    const held = new Set(event.story_ids);
    const unchanged = event.story_ids.every(id => seen.has(id)) && digest.report_story_ids.every(id => held.has(id));
    return unchanged ? { ...event, digest } : event;
  });
}
