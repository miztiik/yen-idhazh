/** How is each digested event told: what happened, who added what, where reports differ, and when? */
import type { StoryEvent } from "../declare-topic-contracts";
import { drawCoverage } from "./draw-report-charts";
import { icon } from "./draw-report-icons";
import { escapeHtml, percent, topicColour } from "./format-report-text";
import { eventCounts, headlineOf, type ReportFacts } from "./read-report-facts";
import { renderTimeline } from "./render-event-timeline";

function pills(event: StoryEvent): string {
  const digest = event.digest!;
  const support = digest.fallback
    ? `<span class="pill watch">${icon("alert")}source summary shown: ${escapeHtml(digest.reasons.join(", "))}</span>`
    : digest.faithfulness === null ? `<span class="pill">not scored</span>`
      : `<span class="pill good">${icon("check")}supported ${percent(digest.faithfulness)}</span>`;
  return support + (digest.conflicts.length > 0 ? `<span class="pill watch">${icon("split")}reports disagree</span>` : "");
}

function facts(event: StoryEvent, view: ReportFacts): string {
  const digest = event.digest!;
  const source = (number: number) => view.stories.get(digest.report_story_ids[number - 1] ?? "")?.source_name ?? `report ${number}`;
  const rows = [["Who", digest.who.join(", ")], ["Where", digest.where], ["When", digest.when], ["Why and how", digest.why_how]]
    .filter(([, value]) => value).map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value!)}</dd></div>`).join("");
  const adds = digest.updates.map(update => `<b>${escapeHtml(source(update.report))}</b><span>${escapeHtml(update.adds)}</span>`).join("");
  // A conflict's words cite reports by number, sometimes more than it lists, so every number is named.
  const numbered = digest.report_story_ids.map((_, index) => `${index + 1} = ${source(index + 1)}`).join(", ");
  const conflicts = digest.conflicts.map(conflict => `<div class="disagree">${escapeHtml(conflict.point)}
    <div class="small">${escapeHtml(numbered)}</div></div>`).join("");
  const rejected = digest.rejected_summary === null ? ""
    : `<details><summary class="small muted">Refused model draft</summary><p>${escapeHtml(digest.rejected_summary)}</p></details>`;
  return (rows ? `<dl class="facts">${rows}</dl>` : "") + (adds ? `<h3 class="small muted">Each report adds</h3><div class="adds">${adds}</div>` : "")
    + conflicts + rejected;
}

export function renderEvents(view: ReportFacts): string {
  if (view.digested.length === 0) return `<p class="empty">No event had two reports, or the model did not run.</p>`;
  const cards = view.digested.map((event, index) => {
    const topic = view.labels.get(event.topic_id);
    return `<article class="card" style="--topic:${topicColour(event.topic_id)}"><h3><span class="number">${index + 1}</span>${escapeHtml(headlineOf(event, view.stories))}</h3>
      <div class="row"><span class="small muted">${eventCounts(event, view.stories)}${topic === undefined ? "" : ` - ${escapeHtml(topic)}`}</span>${drawCoverage(event, view)}<span>${pills(event)}</span></div>
      <p class="prose">${escapeHtml(event.digest!.summary)}</p>
      <details${index === 0 ? " open" : ""}><summary>Facts and timeline</summary>${facts(event, view)}${renderTimeline(event, view)}</details></article>`;
  }).join("");
  const rest = view.events.length - view.digested.length;
  return `${cards}${rest > 0 ? `<p class="muted">${rest} smaller events with two or more reports are listed under their topics.</p>` : ""}`;
}
