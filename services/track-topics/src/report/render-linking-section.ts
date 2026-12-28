/** How did this run's tree and linking measures come out, and how have the linking measures moved? */
import type { Metric } from "@idhazh/common-contracts/config-files/topic-metrics";
import { escapeHtml, shortDay } from "./format-report-text";
import { LEVEL_NAMES, linkingMetrics, metricTarget, metricValue } from "./name-quality-measures";
import type { QualityFacts, RunMeasures } from "./read-quality-facts";

function measureRows(metrics: readonly Metric[], current: RunMeasures, previous: RunMeasures | undefined): string {
  let level: Metric["level"] | null = null;
  return metrics.filter(metric => current.rows.has(metric.id) || previous?.rows.has(metric.id)).map(metric => {
    const heading = metric.level === level ? "" : `<tr><th colspan="4">${LEVEL_NAMES[metric.level]}</th></tr>`;
    level = metric.level;
    return `${heading}<tr><td><b>${escapeHtml(metric.name)}</b><div class="small muted">${escapeHtml(metric.meaning)}</div></td>
    <td>${metricValue(metric, current.rows.get(metric.id))}</td><td>${previous ? metricValue(metric, previous.rows.get(metric.id)) : "-"}</td>
    <td>${metricTarget(metric)}</td></tr>`;
  }).join("");
}

export function renderLinking({ registry, current, history }: QualityFacts): string {
  if (registry === null || current === null) return "";
  const linking = linkingMetrics(registry);
  const head = linking.map(metric => `<th>${escapeHtml(metric.name)}</th>`).join("");
  const runs = [current, ...[...history].reverse()].map((run, index) => `<tr><td>${shortDay(run.date)}${index === 0 ? " (this run)" : ""}</td>
    ${linking.map(metric => `<td>${metricValue(metric, run.rows.get(metric.id))}</td>`).join("")}</tr>`).join("");
  const previous = history.at(-1);
  return `<section class="card"><h2>Event linking</h2><p class="small muted">Wrong and missed joins replay the linker on report pairs a model labelled as one event or two, a later development counting as the same event; no person has confirmed them.</p>
    <table><tr><th>Run</th>${head}</tr>${runs}</table></section>
    <section class="card"><h2>Recorded measures</h2><p class="small muted">Every measure filed in the topic-metrics ledger, with its target from config/topic-metrics.json.</p>
    <table><tr><th>Measure</th><th>This run</th><th>${previous ? shortDay(previous.date) : "Last run"}</th><th>Target</th></tr>
    ${measureRows(registry.metrics, current, previous)}</table></section>`;
}
