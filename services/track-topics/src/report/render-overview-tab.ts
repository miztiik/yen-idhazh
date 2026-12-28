/** What does a reader see first: the briefing, the counts, the health and the biggest events? */
import { drawBars, drawCoverage, drawStoriesPerDay } from "./draw-report-charts";
import { icon } from "./draw-report-icons";
import { count, duration, escapeHtml, percent, plural, topicColour } from "./format-report-text";
import { MEASURE_NAMES } from "./name-quality-measures";
import { eventCounts, headlineOf, type ReportFacts } from "./read-report-facts";

const BIGGEST = 5;
const LARGEST = 8;

function briefing(facts: ReportFacts): string {
  const written = facts.map.briefing;
  if (written?.text) {
    const support = written.faithfulness === null ? "" : `<span class="pill good">supported ${percent(written.faithfulness)}</span>`;
    return `<p class="briefing">${escapeHtml(written.text)}</p><p class="small muted">${icon("sparkles")}Written by the local model from the biggest events. ${support}</p>`;
  }
  const why = written ? ` The model's draft was refused: ${escapeHtml(written.reasons.join(", "))}.` : "";
  return `<p class="empty">No briefing this run.${why}</p>`;
}

function health(facts: ReportFacts): string {
  const judged = facts.map.quality.filter(measure => measure.status !== "unmeasured").length;
  if (facts.watch.length === 0) {
    return `<p class="banner">${icon("check")}All ${judged} quality checks are inside their targets.</p>`;
  }
  return `<p class="banner watch">${icon("alert")}<span>${facts.watch.length} of ${judged} checks to look at: ${facts.watch.map(measure => MEASURE_NAMES[measure.id]).join(", ")}.
    <label class="jump" for="tab-health">See health</label></span></p>`;
}

export function renderOverview(facts: ReportFacts): string {
  const { metrics } = facts.map;
  const tiles = [
    [count(metrics.stories), "Stories", `${count(metrics.story_groups)} after merging repeats`],
    [count(metrics.topics), "Topics", facts.newTopics.size > 0 ? `${facts.newTopics.size} new today` : "over the window"],
    [count(metrics.multi_report_events), "Events in 2+ reports", `${count(metrics.events)} events in all`],
    [duration(facts.taskMs), "Task time", `${plural(facts.map.stages.length, "stage")}`],
  ].map(([value, label, note]) => `<div class="tile">${label}<b>${value}</b><span class="small muted">${note}</span></div>`).join("");
  const biggest = facts.events.slice(0, BIGGEST).map(event => {
    const summary = event.digest?.summary ?? facts.stories.get(event.story_ids[0]!)!.summary;
    const label = facts.labels.get(event.topic_id);
    const topic = label === undefined ? "" : ` - <i class="swatch" style="background:${topicColour(event.topic_id)}"></i>${escapeHtml(label)}`;
    return `<li><div><h3>${escapeHtml(headlineOf(event, facts.stories))}</h3><p class="clamp">${escapeHtml(summary)}</p>
      <span class="small muted">${eventCounts(event, facts.stories)}${topic}</span><br>${drawCoverage(event, facts)}</div></li>`;
  }).join("");
  const largest = facts.topics.slice(0, LARGEST).map(topic => ({
    label: topic.label, value: topic.story_count, text: count(topic.story_count), colour: topicColour(topic.topic_id),
  }));
  return `${briefing(facts)}<div class="tiles">${tiles}</div>${health(facts)}
  <div class="columns"><section class="card"><h2>Biggest events</h2>
    ${biggest ? `<ol class="rank">${biggest}</ol><label class="jump" for="tab-events">All event digests</label>` : `<p class="empty">No event has two reports yet.</p>`}
  </section><div><section class="card"><h2>Stories per day</h2>${drawStoriesPerDay(facts)}</section>
    <section class="card"><h2>Largest topics</h2>${largest.length ? drawBars(largest) : `<p class="empty">No topics.</p>`}
    <label class="jump" for="tab-topics">All topics</label></section></div></div>`;
}
