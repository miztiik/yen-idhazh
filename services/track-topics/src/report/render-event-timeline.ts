/** How did one event develop: its story clusters, oldest first, each linked to its sources? */
import type { Story, StoryEvent } from "../declare-topic-contracts";
import { escapeHtml, shortDay, storyLink } from "./format-report-text";
import type { ReportFacts } from "./read-report-facts";

const ALSO_NAMED = 6;

/** Each other publisher of the same story once, the first few named. */
function alsoLine(repeats: readonly Story[]): string {
  const bySource = [...new Map(repeats.map(story => [story.source_name, story])).values()];
  if (bySource.length === 0) return "";
  const more = bySource.length - ALSO_NAMED;
  return `<div class="small muted">also ${bySource.slice(0, ALSO_NAMED).map(story => storyLink(story, story.source_name)).join(", ")}`
    + `${more > 0 ? ` and ${more} more` : ""}</div>`;
}

export function renderTimeline(event: StoryEvent, view: ReportFacts): string {
  const seenAt = (id: string) => view.stories.get(id)!.published_at ?? view.stories.get(id)!.date;
  const clusters = event.group_ids.map(id => view.groups.get(id)!.story_ids)
    .map(ids => ({ ids, first: ids.map(seenAt).sort()[0]! }))
    .sort((a, b) => a.first.localeCompare(b.first));
  return `<ul class="timeline">${clusters.map(({ ids, first }) => {
    const [lead, ...repeats] = ids.map(id => view.stories.get(id)!);
    return `<li><span class="small muted">${shortDay(first)} - ${escapeHtml(lead!.source_name)}</span><br>${storyLink(lead!, lead!.title)}${alsoLine(repeats)}</li>`;
  }).join("")}</ul>`;
}
