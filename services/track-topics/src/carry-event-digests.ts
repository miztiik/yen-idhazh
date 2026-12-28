/** Which saved event digests and explanations still describe an event exactly, so it needs no new one? */
import type { StoryEvent } from "./declare-topic-contracts";

/** Words are kept while the event gained no report and every report they read is still in the window. */
export function carryEventDigests(events: readonly StoryEvent[], saved: readonly StoryEvent[]): StoryEvent[] {
  const savedByStory = new Map(saved.flatMap(event => event.story_ids.map(id => [id, event] as const)));
  return events.map(event => {
    const before = savedByStory.get(event.story_ids[0]!);
    if (before === undefined) return event;
    const seen = new Set(before.story_ids);
    const held = new Set(event.story_ids);
    if (!event.story_ids.every(id => seen.has(id))) return event;
    const kept = <Words extends { report_story_ids: string[] }>(words: Words | null) =>
      words !== null && words.report_story_ids.every(id => held.has(id)) ? words : null;
    return {
      ...event, digest: kept(before.digest) ?? event.digest, explanation: kept(before.explanation) ?? event.explanation,
    };
  });
}
