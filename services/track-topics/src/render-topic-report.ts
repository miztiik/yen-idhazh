/** How is a topic map shown to a person, as a self-contained page and a short run summary? */
import type { StoryEvent, Story, Topic, TopicMap } from "./declare-topic-contracts";

const MAX_LISTED_OUTLIERS = 300;
const SUMMARY_TOPICS = 20;
const SUMMARY_DIGESTS = 5;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Keep story text from turning into Markdown structure, links or images in a run summary. */
export function escapeMarkdown(value: string): string {
  return value.replace(/https?:\/\/\S+/giu, "").replace(/\s+/gu, " ").replace(/[\\`*_[\]<>|#!]/gu, "\\$&");
}

export function shortDay(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

const percent = (value: number) => `${Math.round(value * 100)}%`;
const colour = (topic: number) => topic < 0 ? "#8a8f98" : `hsl(${Math.round((topic * 137.508) % 360)} 62% 45%)`;
const link = (story: Story, text: string) => /^https?:\/\//iu.test(story.url)
  ? `<a href="${escapeHtml(story.url)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(text)}</a>`
  : escapeHtml(text);

type Alarm = "good" | "watch" | "plain";

function metricCards(map: TopicMap): { label: string; value: string; note: string; alarm: Alarm }[] {
  const m = map.metrics;
  const digests = map.events.filter(event => event.digest !== null);
  const fallbacks = digests.filter(event => event.digest!.fallback).length;
  return [
    { label: "Stories", value: String(m.stories), note: `${m.story_groups} after merging repeats`, alarm: "plain" },
    { label: "Topics", value: String(m.topics), note: `${m.events} events, ${m.multi_report_events} with 2+ reports`, alarm: "plain" },
    { label: "Unassigned", value: percent(m.outlier_share), note: "healthy between 10% and 40%",
      alarm: m.outlier_share < 0.1 || m.outlier_share > 0.4 ? "watch" : "good" },
    { label: "Largest topic", value: percent(m.largest_topic_share), note: "watch above 15%",
      alarm: m.largest_topic_share > 0.15 ? "watch" : "good" },
    { label: "Keyword variety", value: percent(m.keyword_diversity), note: "watch below 80%",
      alarm: m.keyword_diversity < 0.8 ? "watch" : "good" },
    { label: "Cluster validity", value: m.relative_validity === null ? "n/a" : m.relative_validity.toFixed(2),
      note: "higher is better", alarm: "plain" },
    { label: "Event digests", value: String(digests.length), note: `${fallbacks} fell back to the central report`,
      alarm: digests.length > 0 && fallbacks / digests.length > 0.1 ? "watch" : "plain" },
  ];
}

function digestBlock(event: StoryEvent, stories: Map<string, Story>): string {
  const digest = event.digest;
  if (digest === null) return "";
  const source = (number: number) => stories.get(digest.report_story_ids[number - 1] ?? "")?.source_name ?? `report ${number}`;
  const facts = [["Who", digest.who.join(", ")], ["Where", digest.where], ["When", digest.when], ["Why / how", digest.why_how]]
    .filter(([, value]) => value)
    .map(([name, value]) => `<div><dt>${name}</dt><dd>${escapeHtml(value!)}</dd></div>`).join("");
  const badge = digest.fallback
    ? `<span class="badge watch">fallback: ${escapeHtml(digest.reasons.join(", "))}</span>`
    : digest.faithfulness === null ? `<span class="badge">not scored</span>`
      : `<span class="badge good">supported ${percent(digest.faithfulness)}</span>`;
  const updates = digest.updates.map(update =>
    `<li><b>${escapeHtml(source(update.report))}</b> adds: ${escapeHtml(update.adds)}</li>`).join("");
  const conflicts = digest.conflicts.map(conflict =>
    `<li class="watch">Reports disagree (${escapeHtml(conflict.reports.map(source).join(" vs "))}): ${escapeHtml(conflict.point)}</li>`).join("");
  return `<p class="headline">${escapeHtml(digest.headline)} ${badge}</p><p>${escapeHtml(digest.summary)}</p>`
    + (facts ? `<dl>${facts}</dl>` : "")
    + (updates || conflicts ? `<ul class="updates">${updates}${conflicts}</ul>` : "");
}

function eventBlock(event: StoryEvent, stories: Map<string, Story>): string {
  const members = event.story_ids.map(id => stories.get(id)!);
  const span = [event.first_published_at, event.last_published_at].filter(value => value !== null).map(value => shortDay(value!));
  const when = span.length === 2 && span[0] !== span[1] ? `${span[0]} to ${span[1]}` : span[0] ?? shortDay(members[0]!.date);
  const sources = members.map(story =>
    `<li>${link(story, story.title)} <span class="muted">${escapeHtml(story.source_name)}, ${shortDay(story.date)}</span></li>`).join("");
  return `<article class="event">${digestBlock(event, stories)}
    <details><summary>${escapeHtml(members[0]!.title)} <span class="muted">${members.length} reports, ${event.source_count} sources, ${when}</span></summary><ul>${sources}</ul></details></article>`;
}

function topicSection(topic: Topic, map: TopicMap, stories: Map<string, Story>): string {
  const events = map.events.filter(event => event.topic_id === topic.topic_id);
  const multi = events.filter(event => event.story_ids.length > 1);
  const single = events.filter(event => event.story_ids.length === 1);
  const chips = topic.keywords.map(keyword => `<span class="chip">${escapeHtml(keyword.term)}</span>`).join("");
  const singles = single.map(event => {
    const story = stories.get(event.story_ids[0]!)!;
    return `<li>${link(story, story.title)} <span class="muted">${escapeHtml(story.source_name)}, ${shortDay(story.date)}</span></li>`;
  }).join("");
  return `<section id="topic-${topic.topic_id}" style="--topic:${colour(topic.topic_id)}">
    <h2>${escapeHtml(topic.label)} <span class="muted">${topic.story_count} stories, ${topic.source_count} sources</span></h2>
    ${topic.summary ? `<p>${escapeHtml(topic.summary)}</p>` : ""}<div>${chips}</div>
    ${multi.map(event => eventBlock(event, stories)).join("")}
    ${singles ? `<details><summary>${single.length} single-report events</summary><ul>${singles}</ul></details>` : ""}
  </section>`;
}

const STYLE = `
:root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}
body{max-width:1100px;margin:0 auto;padding:24px}
h1{margin-bottom:4px}h2{margin-top:32px}
section h2::before{content:"";display:inline-block;width:.7em;height:.7em;border-radius:50%;margin-right:.45em;background:var(--topic,#888)}
.muted{opacity:.65;font-weight:normal;font-size:.85em}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:16px 0}
.card{border:1px solid #8884;border-radius:10px;padding:10px}.card b{display:block;font-size:1.6em}
.card.good{border-color:#2e9e5b;box-shadow:inset 0 4px #2e9e5b}.card.watch{border-color:#d9822b;box-shadow:inset 0 4px #d9822b}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #8883;padding:4px 8px;text-align:left}
.dot{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px}
.chip{display:inline-block;border:1px solid var(--topic);border-radius:999px;padding:0 10px;margin:2px;font-size:.85em}
.event{border:1px solid color-mix(in srgb,var(--topic,#888) 35%,transparent);border-radius:8px;padding:8px 14px;margin:10px 0}
.headline{font-weight:600;margin-bottom:4px}.badge{font-size:.75em;border-radius:6px;padding:1px 6px;border:1px solid #8886}
.badge.good{border-color:#2e9e5b;color:#2e9e5b}.badge.watch,li.watch{color:#d9822b;border-color:#d9822b}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:4px;margin:6px 0}dt{font-weight:600}dd{margin:0}
`;

export function renderTopicPage(map: TopicMap): string {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const topics = [...map.topics].sort((a, b) => b.story_count - a.story_count);
  const cards = metricCards(map).map(card =>
    `<div class="card ${card.alarm}">${escapeHtml(card.label)}<b>${escapeHtml(card.value)}</b><span class="muted">${escapeHtml(card.note)}</span></div>`).join("");
  const index = topics.map(topic => `<tr><td><span class="dot" style="background:${colour(topic.topic_id)}"></span>
    <a href="#topic-${topic.topic_id}">${escapeHtml(topic.label)}</a></td><td>${topic.story_count}</td><td>${topic.source_count}</td>
    <td class="muted">${escapeHtml(topic.keywords.slice(0, 5).map(keyword => keyword.term).join(", "))}</td></tr>`).join("");
  const sweep = map.sweep.map((row, position) => `<tr><td>${row.min_cluster_size} / ${row.min_samples}${position === 0 ? " (used)" : ""}</td>
    <td>${row.topics}</td><td>${percent(row.outlier_share)}</td><td>${percent(row.largest_share)}</td>
    <td>${row.relative_validity === null ? "n/a" : row.relative_validity.toFixed(3)}</td></tr>`).join("");
  const outlierIds = map.story_groups.filter(group => group.topic_id === -1).flatMap(group => group.story_ids);
  const outliers = outlierIds.slice(0, MAX_LISTED_OUTLIERS).map(id => {
    const story = stories.get(id)!;
    return `<li>${link(story, story.title)} <span class="muted">${escapeHtml(story.source_name)}</span></li>`;
  }).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Topic map ${escapeHtml(map.window.to)}</title><style>${STYLE}</style></head><body>
<h1>Topic map, ${shortDay(map.window.from)} to ${shortDay(map.window.to)}</h1>
<p class="muted">Built ${escapeHtml(map.generated_at)} UTC with ${escapeHtml(map.recipe.encoder_model)}.</p>
<div class="cards">${cards}</div>
<h2>Topics</h2><table><tr><th>Topic</th><th>Stories</th><th>Sources</th><th>Keywords</th></tr>${index}</table>
<h2>Clustering variants <span class="muted">min cluster size / min samples</span></h2>
<table><tr><th>Setting</th><th>Topics</th><th>Unassigned</th><th>Largest</th><th>Validity</th></tr>${sweep}</table>
${topics.map(topic => topicSection(topic, map, stories)).join("")}
<section><h2>Unassigned <span class="muted">${outlierIds.length} stories</span></h2><details><summary>Show</summary><ul>${outliers}</ul></details></section>
</body></html>`;
}

export function renderRunSummary(map: TopicMap): string {
  const md = escapeMarkdown;
  const cards = metricCards(map).map(card => `| ${card.label} | ${card.value} | ${card.alarm === "watch" ? "check" : ""} |`);
  const topics = [...map.topics].sort((a, b) => b.story_count - a.story_count).slice(0, SUMMARY_TOPICS)
    .map(topic => `| ${md(topic.label)} | ${topic.story_count} | ${topic.source_count} | ${md(topic.keywords.slice(0, 5).map(k => k.term).join(", "))} |`);
  const digests = map.events.filter(event => event.digest !== null && !event.digest.fallback).slice(0, SUMMARY_DIGESTS)
    .map(event => `- **${md(event.digest!.headline)}** (${event.source_count} sources): ${md(event.digest!.summary)}`);
  const sweep = map.sweep.map(row => `| ${row.min_cluster_size} / ${row.min_samples} | ${row.topics} | ${percent(row.outlier_share)} | ${percent(row.largest_share)} |`);
  return [
    `## Topic map, ${shortDay(map.window.from)} to ${shortDay(map.window.to)}`,
    "", "| Measure | Value | |", "|---|---|---|", ...cards,
    "", "### Largest topics", "", "| Topic | Stories | Sources | Keywords |", "|---|---|---|---|", ...topics,
    "", "### Consolidated event digests", "", ...(digests.length ? digests : ["None yet."]),
    "", "### Clustering variants", "", "| min size / samples | Topics | Unassigned | Largest |", "|---|---|---|---|", ...sweep,
    "", "Full drill-down: download the topic report artifact.", "",
  ].join("\n");
}
