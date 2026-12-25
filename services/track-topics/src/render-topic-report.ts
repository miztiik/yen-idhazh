/** How is a topic map shown to a person, as a self-contained page and a short run summary? */
import type { MeasureId, QualityMeasure, Story, StoryEvent, StoryGroup, Topic, TopicMap } from "./declare-topic-contracts";

const MAX_LISTED_OUTLIERS = 300;
const PAGE_EVENTS = 10;
const SUMMARY_TOPICS = 20;
const SUMMARY_EVENTS = 5;

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Keep story text from turning into Markdown structure, links or images in a run summary. */
export function escapeMarkdown(value: string): string {
  return value.replace(/(?:https?:\/\/|www\.)\S+/giu, "").replace(/\s+/gu, " ").replace(/[\\`*_[\]<>|#!]/gu, "\\$&");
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

const MEASURE_NAMES: Record<MeasureId, string> = {
  outlier_share: "Unassigned", silhouette: "Silhouette", dbcv: "DBCV", coherence_cv: "Coherence (C_v)",
  keyword_diversity: "Keyword variety", largest_topic_share: "Largest topic", label_faithfulness: "Name faithfulness",
  label_parse_rate: "Replies parsed", digest_pass_rate: "Digests passed", new_unassigned_share: "New stories unassigned",
};
const SHARES = new Set<MeasureId>([
  "outlier_share", "keyword_diversity", "largest_topic_share", "label_parse_rate", "digest_pass_rate", "new_unassigned_share",
]);

function measureText(measure: QualityMeasure): { value: string; note: string } {
  const show = (value: number) => SHARES.has(measure.id) ? percent(value) : value.toFixed(2);
  const target = measure.at_least !== null && measure.at_most !== null ? `target ${show(measure.at_least)} to ${show(measure.at_most)}`
    : measure.at_least !== null ? `target ${show(measure.at_least)} or more`
    : measure.at_most !== null ? `target ${show(measure.at_most)} or less` : "no target";
  return { value: measure.value === null ? "not measured" : show(measure.value), note: target };
}

function metricCards(map: TopicMap): { label: string; value: string; note: string; alarm: Alarm }[] {
  const m = map.metrics;
  return [
    { label: "Stories", value: String(m.stories), note: `${m.story_groups} after merging repeats`, alarm: "plain" },
    { label: "Topics", value: String(m.topics), note: `${m.events} events, ${m.multi_report_events} with 2+ reports`, alarm: "plain" },
    ...map.quality.map(measure => ({
      label: MEASURE_NAMES[measure.id], ...measureText(measure),
      alarm: measure.status === "unmeasured" ? "plain" as const : measure.status,
    })),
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
  // A conflict's words cite reports by number, sometimes more than it lists, so every number is named.
  const numbered = digest.report_story_ids.map((_, index) => `${index + 1} = ${source(index + 1)}`).join(", ");
  const conflicts = digest.conflicts.map(conflict =>
    `<li class="watch">Reports disagree: ${escapeHtml(conflict.point)} <span class="muted">(${escapeHtml(numbered)})</span></li>`).join("");
  const rejected = digest.rejected_summary === null ? ""
    : `<details><summary class="muted">Refused draft</summary><p>${escapeHtml(digest.rejected_summary)}</p></details>`;
  return `<p class="headline">${escapeHtml(digest.headline)} ${badge}</p><p>${escapeHtml(digest.summary)}</p>${rejected}`
    + (facts ? `<dl>${facts}</dl>` : "")
    + (updates || conflicts ? `<ul class="updates">${updates}${conflicts}</ul>` : "");
}

const storyItem = (story: Story, extra = "") =>
  `<li>${link(story, story.title)} <span class="muted">${escapeHtml(story.source_name)}, ${shortDay(story.date)}</span>${extra}</li>`;

const headlineOf = (event: StoryEvent, stories: Map<string, Story>) =>
  event.digest?.headline ?? stories.get(event.story_ids[0]!)!.title;

function eventDays(event: StoryEvent, stories: Map<string, Story>): string {
  const span = [event.first_published_at, event.last_published_at].filter(value => value !== null).map(value => shortDay(value!));
  if (span.length === 2 && span[0] !== span[1]) return `${span[0]} to ${span[1]}`;
  return span[0] ?? shortDay(stories.get(event.story_ids[0]!)!.date);
}

/** One line per story cluster, oldest first, so an event reads as it developed. */
function clusterItems(event: StoryEvent, groups: Map<string, StoryGroup>, stories: Map<string, Story>): string {
  const seenAt = (story: Story) => story.published_at ?? story.date;
  return event.group_ids
    .map(id => groups.get(id)!.story_ids.map(storyId => stories.get(storyId)!))
    .map(members => ({ lead: members[0]!, repeats: members.slice(1), first: members.map(seenAt).sort()[0]! }))
    .sort((a, b) => a.first.localeCompare(b.first))
    .map(({ lead, repeats }) => storyItem(lead, repeats.length === 0 ? ""
      : ` <span class="muted">also ${repeats.map(story => link(story, story.source_name)).join(", ")}</span>`))
    .join("");
}

function eventBlock(event: StoryEvent, groups: Map<string, StoryGroup>, stories: Map<string, Story>): string {
  const lead = stories.get(event.story_ids[0]!)!;
  const counts = `${event.story_ids.length} reports, ${event.source_count} sources, ${eventDays(event, stories)}`;
  return `<article class="event" id="${escapeHtml(event.event_id)}">${digestBlock(event, stories)}
    <details><summary>${escapeHtml(lead.title)} <span class="muted">${counts}</span></summary><ul>${clusterItems(event, groups, stories)}</ul></details></article>`;
}

function topicSection(topic: Topic, map: TopicMap, groups: Map<string, StoryGroup>, stories: Map<string, Story>): string {
  const events = map.events.filter(event => event.topic_id === topic.topic_id);
  const multi = events.filter(event => event.story_ids.length > 1);
  const single = events.filter(event => event.story_ids.length === 1);
  const chips = topic.keywords.map(keyword => `<span class="chip">${escapeHtml(keyword.term)}</span>`).join("");
  const singles = single.map(event => storyItem(stories.get(event.story_ids[0]!)!)).join("");
  return `<section id="topic-${topic.topic_id}" style="--topic:${colour(topic.topic_id)}">
    <h2>${escapeHtml(topic.label)} <span class="muted">${topic.story_count} stories, ${topic.source_count} sources</span></h2>
    ${topic.summary ? `<p>${escapeHtml(topic.summary)}</p>` : ""}<div>${chips}</div>
    ${multi.map(event => eventBlock(event, groups, stories)).join("")}
    ${singles ? `<details><summary>${single.length} single-report events</summary><ul>${singles}</ul></details>` : ""}
  </section>`;
}

const STYLE = `
:root{color-scheme:light dark;font:15px/1.5 system-ui,sans-serif}
body{max-width:1100px;margin:0 auto;padding:24px}
h1{margin-bottom:4px}h2{margin-top:32px}
section h2::before,.biggest li::before{content:"";display:inline-block;width:.7em;height:.7em;border-radius:50%;margin-right:.45em;background:var(--topic,#888)}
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
.biggest{list-style:none;padding:0}.biggest li{margin:8px 0}
`;

export function renderTopicPage(map: TopicMap): string {
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const groups = new Map(map.story_groups.map(group => [group.group_id, group]));
  const topics = [...map.topics].sort((a, b) => b.story_count - a.story_count);
  const labels = new Map(topics.map(topic => [topic.topic_id, topic.label]));
  const cards = metricCards(map).map(card =>
    `<div class="card ${card.alarm}">${escapeHtml(card.label)}<b>${escapeHtml(card.value)}</b><span class="muted">${escapeHtml(card.note)}</span></div>`).join("");
  const multiStory = map.events.filter(event => event.story_ids.length > 1);
  const biggest = multiStory.slice(0, PAGE_EVENTS).map(event => {
    const topic = labels.has(event.topic_id)
      ? `<a href="#topic-${event.topic_id}">${escapeHtml(labels.get(event.topic_id)!)}</a>` : "no topic";
    return `<li style="--topic:${colour(event.topic_id)}"><a href="#${escapeHtml(event.event_id)}">${escapeHtml(headlineOf(event, stories))}</a>
      <span class="muted">${event.source_count} sources, ${eventDays(event, stories)}, ${topic}</span></li>`;
  }).join("");
  const index = topics.map(topic => `<tr><td><span class="dot" style="background:${colour(topic.topic_id)}"></span>
    <a href="#topic-${topic.topic_id}">${escapeHtml(topic.label)}</a></td><td>${topic.story_count}</td><td>${topic.source_count}</td>
    <td class="muted">${escapeHtml(topic.keywords.slice(0, 5).map(keyword => keyword.term).join(", "))}</td></tr>`).join("");
  const sweep = map.sweep.map((row, position) => `<tr><td>${row.min_cluster_size} / ${row.min_samples}${position === 0 ? " (used)" : ""}</td>
    <td>${row.topics}</td><td>${percent(row.outlier_share)}</td><td>${percent(row.largest_share)}</td>
    <td>${row.relative_validity === null ? "n/a" : row.relative_validity.toFixed(3)}</td></tr>`).join("");
  const looseEvents = multiStory.filter(event => event.topic_id === -1);
  const inLooseEvents = new Set(looseEvents.flatMap(event => event.story_ids));
  const outlierIds = map.story_groups.filter(group => group.topic_id === -1).flatMap(group => group.story_ids);
  const outliers = outlierIds.filter(id => !inLooseEvents.has(id)).slice(0, MAX_LISTED_OUTLIERS)
    .map(id => storyItem(stories.get(id)!)).join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Topic map ${escapeHtml(map.window.to)}</title><style>${STYLE}</style></head><body>
<h1>Topic map, ${shortDay(map.window.from)} to ${shortDay(map.window.to)}</h1>
<p class="muted">Built ${escapeHtml(map.generated_at)} UTC with ${escapeHtml(map.recipe.encoder_model)}.</p>
<div class="cards">${cards}</div>
${biggest ? `<h2>Biggest events</h2><ul class="biggest">${biggest}</ul>` : ""}
<h2>Topics</h2><table><tr><th>Topic</th><th>Stories</th><th>Sources</th><th>Keywords</th></tr>${index}</table>
<h2>Clustering variants <span class="muted">min cluster size / min samples</span></h2>
<table><tr><th>Setting</th><th>Topics</th><th>Unassigned</th><th>Largest</th><th>Validity</th></tr>${sweep}</table>
${topics.map(topic => topicSection(topic, map, groups, stories)).join("")}
<section><h2>Unassigned <span class="muted">${outlierIds.length} stories</span></h2>
${looseEvents.map(event => eventBlock(event, groups, stories)).join("")}
<details><summary>Show the rest</summary><ul>${outliers}</ul></details></section>
</body></html>`;
}

export function renderRunSummary(map: TopicMap): string {
  const md = escapeMarkdown;
  const stories = new Map(map.stories.map(story => [story.story_id, story]));
  const cards = metricCards(map).map(card => `| ${card.label} | ${card.value} | ${card.alarm === "watch" ? "check" : ""} |`);
  const topics = [...map.topics].sort((a, b) => b.story_count - a.story_count).slice(0, SUMMARY_TOPICS)
    .map(topic => `| ${md(topic.label)} | ${topic.story_count} | ${topic.source_count} | ${md(topic.keywords.slice(0, 5).map(k => k.term).join(", "))} |`);
  const events = map.events.filter(event => event.story_ids.length > 1).slice(0, SUMMARY_EVENTS).map(event => {
    const text = event.digest && !event.digest.fallback ? `: ${md(event.digest.summary)}` : "";
    return `- **${md(headlineOf(event, stories))}** (${event.source_count} sources)${text}`;
  });
  const sweep = map.sweep.map(row => `| ${row.min_cluster_size} / ${row.min_samples} | ${row.topics} | ${percent(row.outlier_share)} | ${percent(row.largest_share)} |`);
  return [
    `## Topic map, ${shortDay(map.window.from)} to ${shortDay(map.window.to)}`,
    "", "| Measure | Value | |", "|---|---|---|", ...cards,
    "", "### Biggest events", "", ...(events.length ? events : ["None."]),
    "", "### Largest topics", "", "| Topic | Stories | Sources | Keywords |", "|---|---|---|---|", ...topics,
    "", "### Clustering variants", "", "| min size / samples | Topics | Unassigned | Largest |", "|---|---|---|---|", ...sweep,
    "", "Full drill-down: download the topic report artifact.", "",
  ].join("\n");
}
