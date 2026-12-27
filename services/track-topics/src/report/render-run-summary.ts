/** What does the workflow's run page show: health, briefing, biggest events, time and checks, in Markdown? */
import type { TopicMap } from "../declare-topic-contracts";
import { count, dayRange, duration, escapeMarkdown, percent, shortDay } from "./format-report-text";
import { FIT_REASONS, linkingMetrics, MEASURE_NAMES, measureValue, metricValue, STAGE_NAMES, targetText } from "./name-quality-measures";
import type { MachineFacts } from "./read-machine-facts";
import type { QualityFacts } from "./read-quality-facts";
import { eventCounts, headlineOf, readReportFacts } from "./read-report-facts";

const BIGGEST = 5;
const TOPICS = 20;

const table = (head: readonly string[], rows: readonly (readonly string[])[]) =>
  [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map(row => `| ${row.join(" | ")} |`)].join("\n");

const fold = (summary: string, body: string) => `<details>\n<summary>${summary}</summary>\n\n${body}\n\n</details>`;

export function renderRunSummary(map: TopicMap, machine: MachineFacts | null, quality: QualityFacts): string {
  const md = escapeMarkdown;
  const view = readReportFacts(map);
  const { metrics } = map;
  const health = view.watch.length === 0
    ? "> [!NOTE]\n> All quality checks are inside their targets."
    : `> [!WARNING]\n> To check: ${view.watch.map(measure => MEASURE_NAMES[measure.id]).join(", ")}.`;
  const briefing = map.briefing?.text ? md(map.briefing.text) : "_No briefing this run._";
  const biggest = view.events.slice(0, BIGGEST).map((event, index) => {
    const text = event.digest && !event.digest.fallback ? `<br>${md(event.digest.summary)}` : "";
    return `${index + 1}. **${md(headlineOf(event, view.stories))}**<br><sub>${eventCounts(event, view.stories)}</sub>${text}`;
  });
  const minutes = map.stages.map(stage => Number((stage.duration_ms / 60_000).toFixed(1)));
  const chart = ["```mermaid", "xychart-beta horizontal", '  title "Minutes per stage"',
    `  x-axis [${map.stages.map(stage => `"${STAGE_NAMES[stage.stage] ?? "other"}"`).join(", ")}]`,
    // Without a range the axis starts at the smallest value and draws it as nothing.
    `  y-axis "minutes" 0 --> ${Math.max(1, Math.ceil(Math.max(0, ...minutes)))}`,
    `  bar [${minutes.join(", ")}]`, "```"].join("\n");
  const stages = table(["Stage", "Time", "Items"],
    map.stages.map(stage => [STAGE_NAMES[stage.stage] ?? md(stage.stage), duration(stage.duration_ms), count(stage.items)]));
  const checks = table(["Check", "Value", "Target", "Verdict"], map.quality.map(measure => [
    MEASURE_NAMES[measure.id], measureValue(measure.id, measure.value), targetText(measure),
    measure.status === "good" ? "in target" : measure.status === "watch" ? "**check**" : "not measured",
  ]));
  const topics = table(["Topic", "Stories", "Sources", "Keywords"], view.topics.slice(0, TOPICS).map(topic => [
    md(topic.label), count(topic.story_count), count(topic.source_count), md(topic.keywords.slice(0, 5).map(k => k.term).join(", ")),
  ]));
  const sweep = table(["min size / samples", "Topics", "Unassigned", "Largest"], map.sweep.map(row => [
    `${row.min_cluster_size} / ${row.min_samples}`, count(row.topics), percent(row.outlier_share), percent(row.largest_share),
  ]));
  const run = [
    `- ${map.fit_reason === null ? "Update: saved topics kept" : `Fit: ${FIT_REASONS[map.fit_reason]}`}; topics fitted ${shortDay(map.fitted_on)}.`,
    `- Encoder ${md(map.recipe.encoder_model)}; text model ${md(map.generation?.model_id ?? "none")}.`,
    ...(machine === null ? [] : [`- ${md(machine.cpu)}, ${machine.cores} cores, ${machine.memory_gb.toFixed(1)} GB.`]),
  ].join("\n");
  const { registry, current, history } = quality;
  const previous = history.at(-1);
  const linking = registry === null || current === null ? null
    : table(["Event linking", "This run", previous ? shortDay(previous.date) : "Last run"], linkingMetrics(registry).map(metric => [
      md(metric.name), metricValue(metric, current.rows.get(metric.id)),
      previous ? metricValue(metric, previous.rows.get(metric.id)) : "-",
    ]));
  return [
    `## Topic map, ${dayRange(map.window.from, map.window.to)}`,
    health,
    "Full report: the `topic-report` artifact of this run.",
    briefing,
    table(["Stories", "Topics", "Events in 2+ reports", "Task time"],
      [[count(metrics.stories), `${count(metrics.topics)}${view.newTopics.size ? ` (${view.newTopics.size} new)` : ""}`,
        count(metrics.multi_report_events), duration(view.taskMs)]]),
    "### Biggest events",
    biggest.length ? biggest.join("\n") : "None.",
    "### Time taken",
    ...(map.stages.length ? [chart, stages] : ["Not timed."]),
    "### Health",
    checks,
    ...(linking === null ? [] : ["### Event linking", linking]),
    fold(`Largest ${TOPICS} topics`, topics),
    fold("Clustering variants", sweep),
    fold("Run and machine", run),
    "",
  ].join("\n\n");
}
