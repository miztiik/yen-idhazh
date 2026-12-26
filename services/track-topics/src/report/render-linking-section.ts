/** How do this run's event links hold up, and how have the linking measures moved over past runs? */
import type { TopicQualityRow } from "@idhazh/common-contracts";
import { count, percent, shortDay } from "./format-report-text";
import { LINKING_MEASURES, linkingValue } from "./name-quality-measures";
import type { QualityFacts } from "./read-quality-facts";

const orNone = (value: number | null, format: (value: number) => string) => value === null ? "not measured" : format(value);
const ratio = (value: number) => value.toFixed(3);

function facts(row: TopicQualityRow): readonly (readonly [string, string])[] {
  return [
    ["Events spanning two or more days", count(row.multi_day_events)],
    ["Events longer than the join window", count(row.events_longer_than_join_window)],
    ["Events repeating a headline on another day", count(row.repeated_headline_events)],
    ["B-Cubed precision and recall", `${orNone(row.b_cubed_precision, ratio)} and ${orNone(row.b_cubed_recall, ratio)}`],
    ["Wrong joins on different days", orNone(row.next_day_wrong_join_share, percent)],
    ["Missed joins on different days", orNone(row.next_day_missed_join_share, percent)],
    ["Near copies labelled one event", `${orNone(row.near_copy_precision, percent)} of ${orNone(row.near_copy_labelled_pairs, count)} pairs`],
    ["Labelled reports and pairs", row.labelled_reports === null ? "not replayed"
      : `${count(row.labelled_reports)} reports, ${count(row.labelled_same_pairs!)} same, ${count(row.labelled_different_pairs!)} different`],
  ];
}

export function renderLinking({ current, history }: QualityFacts): string {
  if (current === null) return "";
  const list = facts(current).map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("");
  const head = LINKING_MEASURES.map(measure => `<th>${measure.name}</th>`).join("");
  const rows = [current, ...[...history].reverse()].map((row, index) => `<tr><td>${shortDay(row.date)}${index === 0 ? " (this run)" : ""}</td>
    ${LINKING_MEASURES.map(measure => `<td>${linkingValue(measure, row)}</td>`).join("")}</tr>`).join("");
  return `<section class="card"><h2>Event linking</h2><p class="small muted">Wrong and missed joins replay the linker on report pairs a model labelled; no person has confirmed them.</p>
    <dl class="facts">${list}</dl><table><tr><th>Run</th>${head}</tr>${rows}</table></section>`;
}
