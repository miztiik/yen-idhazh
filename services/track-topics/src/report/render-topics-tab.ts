/** What is in each topic: its name, why the model named it so, its keywords, events and newest stories? */
import type { StoryEvent, Topic } from "../declare-topic-contracts";
import { escapeHtml, plural, shortDay, storyLink, topicColour } from "./format-report-text";
import { eventCounts, headlineOf, type ReportFacts } from "./read-report-facts";
import { renderTimeline } from "./render-event-timeline";

const NEWEST_SINGLES = 10;
const UNASSIGNED_LISTED = 100;

function newest(view: ReportFacts, ids: readonly string[], limit: number): string {
  const rows = ids.map(id => view.stories.get(id)!)
    .sort((a, b) => (b.published_at ?? b.date).localeCompare(a.published_at ?? a.date)).slice(0, limit);
  return `<ul>${rows.map(story => `<li>${storyLink(story, story.title)} <span class="small muted">${escapeHtml(story.source_name)}, ${shortDay(story.date)}</span></li>`).join("")}</ul>`;
}

/** Every multi-report event opens its timeline; the digested ones point at the Events tab, pairs fold into one. */
function topicEvents(view: ReportFacts, events: readonly StoryEvent[]): string {
  const digested = new Set(view.digested.map(event => event.event_id));
  const summary = (event: StoryEvent) =>
    `${escapeHtml(headlineOf(event, view.stories))} <span class="small muted">${eventCounts(event, view.stories)}</span>`;
  const larger = events.filter(event => event.story_ids.length > 2 || digested.has(event.event_id)).map(event => digested.has(event.event_id)
    ? `<li>${summary(event)} <span class="pill">in Events</span></li>`
    : `<li><details><summary>${summary(event)}</summary>${renderTimeline(event, view)}</details></li>`).join("");
  const pairs = events.filter(event => event.story_ids.length === 2 && !digested.has(event.event_id));
  const folded = pairs.length === 0 ? "" : `<details><summary>${plural(pairs.length, "event")} with 2 reports</summary>
    <ul>${pairs.map(event => `<li>${summary(event)}${renderTimeline(event, view)}</li>`).join("")}</ul></details>`;
  return larger === "" && folded === "" ? "" : `<h3 class="small muted">Events</h3><ul>${larger}</ul>${folded}`;
}

function topicBody(view: ReportFacts, topic: Topic): string {
  const quotes = topic.topic_sentences.map(row => {
    const story = view.stories.get(row.story_id);
    return story === undefined ? "" : `<blockquote>${storyLink(story, row.sentence)}
      <span class="small muted">${escapeHtml(story.source_name)}, ${shortDay(story.date)}</span></blockquote>`;
  }).join("");
  const keywords = `<p>${topic.keywords.slice(0, 8).map(keyword =>
    `<span class="pill" title="similarity to the topic ${keyword.score.toFixed(2)}">${escapeHtml(keyword.term)}</span>`).join(" ")}</p>`;
  const events = view.map.events.filter(event => event.topic_id === topic.topic_id);
  const singles = events.filter(event => event.story_ids.length === 1).flatMap(event => event.story_ids);
  return `<div class="body">${quotes ? `<h3 class="small muted">Topic sentences</h3>${quotes}` : ""}<h3 class="small muted">Keywords</h3>${keywords}
    ${topicEvents(view, events.filter(event => event.story_ids.length > 1))}
    ${singles.length ? `<h3 class="small muted">Newest of ${plural(singles.length, "single report")}</h3>${newest(view, singles, NEWEST_SINGLES)}` : ""}</div>`;
}

export function renderTopics(view: ReportFacts): string {
  const most = Math.max(1, view.topics[0]?.story_count ?? 1);
  const list = view.topics.map(topic => {
    const fresh = view.newTopics.has(topic.topic_id) ? `<span class="pill new">New</span>` : `<span class="pill">since ${shortDay(topic.first_seen)}</span>`;
    const source = topic.label_reason === null ? "" : `<span class="pill watch">${
      topic.label_check === "passed" ? "headline phrase" : "keyword title"}</span>`;
    return `<details class="topic" style="--topic:${topicColour(topic.topic_id)}"><summary><i class="swatch" style="background:${topicColour(topic.topic_id)}"></i>
      <span><b>${escapeHtml(topic.label)}</b> ${fresh}${source}<span class="one">${escapeHtml(topic.summary ?? topic.keywords.slice(0, 5).map(keyword => keyword.term).join(", "))}</span></span>
      <span class="size"><span class="track"><span style="width:${Math.round(topic.story_count / most * 100)}%;background:${topicColour(topic.topic_id)}"></span></span>
      <span class="figure">${plural(topic.story_count, "story", "stories")}</span></span>
      <span class="figure">${plural(topic.source_count, "source")}</span></summary>${topicBody(view, topic)}</details>`;
  }).join("");
  const intro = view.topics.length === 0 ? `<p class="empty">No topics were found.</p>`
    : `<p class="muted">${plural(view.topics.length, "topic")}, largest first. Open one for its keywords, topic sentences and stories.</p>`;
  return `${intro}${list}${unassignedSection(view)}`;
}

/** The stories no topic claims: their events first, then the newest single reports. */
function unassignedSection(view: ReportFacts): string {
  if (view.unassigned.length === 0) return "";
  const loose = view.events.filter(event => event.topic_id === -1);
  const inLoose = new Set(loose.flatMap(event => event.story_ids));
  const singles = view.unassigned.filter(id => !inLoose.has(id));
  return `<details class="topic"><summary><i class="swatch" style="background:var(--none)"></i>
    <span><b>Unassigned</b><span class="one">No topic claims these.</span></span><span class="size"><span></span><span class="figure">${plural(view.unassigned.length, "story", "stories")}</span></span></summary>
    <div class="body">${topicEvents(view, loose)}${singles.length ? `<h3 class="small muted">Newest of ${plural(singles.length, "single report")}</h3>${newest(view, singles, UNASSIGNED_LISTED)}` : ""}</div></details>`;
}
