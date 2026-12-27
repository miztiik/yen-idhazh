/** Are the topics good, judged measure by measure, and which clustering variant was used? */
import type { MeasureId } from "../declare-topic-contracts";
import { drawBand, drawScores, drawSweep } from "./draw-report-charts";
import { icon } from "./draw-report-icons";
import { escapeHtml, percent } from "./format-report-text";
import { MEASURE_MEANING, MEASURE_NAMES, measureValue, targetText } from "./name-quality-measures";
import { headlineOf, type ReportFacts } from "./read-report-facts";

const verdict = (status: string) => status === "good" ? `<span class="pill good">${icon("check")}in target</span>`
  : status === "watch" ? `<span class="pill watch">${icon("alert")}check</span>` : `<span class="pill">not measured</span>`;

function reasons(view: ReportFacts): string {
  const tally = new Map<string, number>();
  const add = (kind: string, reason: string) => tally.set(`${kind}: ${reason}`, (tally.get(`${kind}: ${reason}`) ?? 0) + 1);
  for (const topic of view.topics) if (topic.label_reason !== null && topic.label_reason !== "not_labelled") add("Name", topic.label_reason);
  for (const event of view.digested) for (const reason of event.digest!.reasons) add("Digest", reason);
  if (tally.size === 0) return "";
  const rows = [...tally].sort((a, b) => b[1] - a[1])
    .map(([reason, total]) => `<tr><td>${escapeHtml(reason.replaceAll("_", " "))}</td><td>${total}</td></tr>`).join("");
  return `<section class="card"><h2>What was refused or trimmed</h2><table><tr><th>Reason</th><th>Count</th></tr>${rows}</table></section>`;
}

export function renderHealth(view: ReportFacts, digestFloor: number, linking: string): string {
  const fitted = view.map.fit_reason === null ? ` Cluster shape measures are those of the last fit.` : "";
  const rows = view.map.quality.map(measure => `<tr><td><b>${MEASURE_NAMES[measure.id]}</b><div class="small muted">${MEASURE_MEANING[measure.id]}</div></td>
    <td>${measureValue(measure.id, measure.value)}<div class="small muted">target ${targetText(measure)}</div></td>
    <td>${drawBand(measure)}</td><td>${verdict(measure.status)}</td></tr>`).join("");
  const scores = view.digested.flatMap(event => event.digest!.faithfulness === null ? [] : [event.digest!.faithfulness]);
  const below = view.digested.filter(event => (event.digest!.faithfulness ?? 1) < digestFloor)
    .map(event => `<li>${escapeHtml(headlineOf(event, view.stories))}</li>`).join("");
  const sweep = view.map.sweep.map((row, index) => `<tr><td>${row.min_cluster_size} / ${row.min_samples}${index === 0 ? " (used)" : ""}</td>
    <td>${row.topics}</td><td>${percent(row.outlier_share)}</td><td>${percent(row.largest_share)}</td>
    <td>${row.relative_validity === null ? "n/a" : row.relative_validity.toFixed(3)}</td></tr>`).join("");
  const outlierTarget = view.map.quality.find(measure => measure.id === ("outlier_share" satisfies MeasureId));
  return `<section class="card"><h2>Quality checks</h2><p class="small muted">Targets come from config/topic-metrics.json and config/track-topics.json and never choose the output.${fitted}</p>
    <table><tr><th>Check</th><th>Value</th><th>Against target</th><th></th></tr>${rows}</table></section>
    ${linking}
    ${scores.length ? `<section class="card"><h2>Digest faithfulness</h2><p class="small muted">Each dot is one event summary's weakest sentence.</p>${drawScores(scores, digestFloor)}
    ${below ? `<p class="small">Below the pass line, so a source summary is shown:</p><ul class="small">${below}</ul>` : ""}</section>` : ""}
    ${reasons(view)}
    ${sweep ? `<section class="card"><h2>Clustering variants</h2><p class="small muted">Min cluster size / min samples. Ringed point is the one used; shaded band is the unassigned target.</p>
    ${drawSweep(view.map.sweep, outlierTarget)}<table><tr><th>Setting</th><th>Topics</th><th>Unassigned</th><th>Largest</th><th>Validity</th></tr>${sweep}</table></section>` : ""}`;
}
