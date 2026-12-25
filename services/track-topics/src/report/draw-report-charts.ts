/** How is a topic map's shape drawn as small inline SVG and HTML charts, without scripts? */
import type { QualityMeasure, StoryEvent, SweepRow } from "../declare-topic-contracts";
import { windowDates } from "../read-published-stories";
import { escapeHtml, percent, shortDay, topicColour } from "./format-report-text";
import type { ReportFacts } from "./read-report-facts";

const DAY_MS = 86_400_000;
const round = (value: number) => Math.round(value * 100) / 100;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function reportWindow(facts: ReportFacts): string[] {
  const { from, to } = facts.map.window;
  return windowDates(to, Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS) + 1);
}

/** Every story of the window as one strip, split by topic, unassigned last. */
export function drawRibbon(facts: ReportFacts): string {
  const total = facts.map.metrics.stories || 1;
  let x = 0;
  const parts = [...facts.topics.map(topic => ({ id: topic.topic_id, label: topic.label, stories: topic.story_count })),
    { id: -1, label: "Unassigned", stories: facts.unassigned.length }];
  const rects = parts.map(part => {
    const width = part.stories / total * 1000;
    const rect = `<rect x="${round(x)}" width="${round(Math.max(0, width - 1))}" height="6" fill="${part.id < 0 ? "var(--none)" : topicColour(part.id)}">`
      + `<title>${escapeHtml(part.label)}: ${part.stories}</title></rect>`;
    x += width;
    return rect;
  }).join("");
  return `<svg class="ribbon" viewBox="0 0 1000 6" preserveAspectRatio="none" role="img" aria-label="Share of stories per topic">${rects}</svg>`;
}

/** One dot per day of the window, sized by how many of the event's reports ran that day. */
export function drawCoverage(event: StoryEvent, facts: ReportFacts): string {
  const days = reportWindow(facts);
  const counts = new Array<number>(days.length).fill(0);
  for (const id of event.story_ids) {
    const at = days.indexOf(facts.stories.get(id)!.date);
    counts[at < 0 ? 0 : at]!++;
  }
  const dots = counts.map((n, index) => `<circle cx="${index * 16 + 8}" cy="14" r="${n === 0 ? 1.25 : round(Math.min(7.5, 2 + 1.5 * Math.sqrt(n)))}"`
    + `${n === 0 ? ' class="none"' : ""}><title>${shortDay(days[index]!)}: ${n}</title></circle>`).join("");
  return `<svg class="coverage" viewBox="0 0 ${days.length * 16} 28" role="img" aria-label="Reports per day" style="color:${topicColour(event.topic_id)}">${dots}</svg>`;
}

/** Stories per published day: those a topic holds and those it does not. */
export function drawStoriesPerDay(facts: ReportFacts): string {
  const days = reportWindow(facts);
  const column = new Map(days.map((day, index) => [day, index]));
  const table = days.map(() => [0, 0]);
  for (const group of facts.map.story_groups) {
    for (const id of group.story_ids) table[column.get(facts.stories.get(id)!.date) ?? 0]![group.topic_id >= 0 ? 0 : 1]!++;
  }
  const series = [{ name: "In a topic", colour: "var(--bar)" }, { name: "Unassigned", colour: "var(--none)" }];
  const tallest = Math.max(1, ...table.map(row => row[0]! + row[1]!));
  const width = 420 / days.length;
  const bars = table.map((row, index) => {
    let y = 150;
    const total = row[0]! + row[1]!;
    const parts = row.map((n, at) => {
      const height = n / tallest * 140;
      y -= height;
      return height === 0 ? "" : `<rect x="${round(index * width + 2)}" y="${round(y)}" width="${round(width - 4)}" height="${round(height)}" fill="${series[at]!.colour}"/>`;
    }).join("");
    const middle = round((index + 0.5) * width);
    const none = total === 0 ? `<text x="${middle}" y="146" text-anchor="middle">none</text>` : "";
    const anchor = index === 0 ? "start" : index === days.length - 1 ? "end" : "middle";
    const label = index === 0 || index === days.length - 1 || index === Math.floor(days.length / 2)
      ? `<text x="${index === 0 ? 0 : index === days.length - 1 ? 420 : middle}" y="166" text-anchor="${anchor}">${shortDay(days[index]!)}</text>` : "";
    return `<g>${parts}<title>${shortDay(days[index]!)}: ${total} stories</title></g>${none}${label}`;
  }).join("");
  const legend = series.map(row => `<li><i style="background:${row.colour}"></i>${row.name}</li>`).join("");
  return `<svg class="chart" viewBox="0 0 420 170" role="img" aria-label="Stories per day">`
    + `<text x="0" y="9">${tallest}</text>${bars}</svg><ul class="legend">${legend}</ul>`;
}

export function drawBars(rows: readonly { label: string; value: number; text: string; colour: string }[]): string {
  const most = Math.max(1e-9, ...rows.map(row => row.value));
  return `<ul class="bars">${rows.map(row => `<li><span class="name">${escapeHtml(row.label)}</span>`
    + `<span class="track"><span style="width:${round(row.value / most * 100)}%;background:${row.colour}"></span></span>`
    + `<span class="figure">${escapeHtml(row.text)}</span></li>`).join("")}</ul>`;
}

/** The measure's value against its target band on a 0 to 1 scale. */
export function drawBand(measure: QualityMeasure): string {
  if (measure.value === null) return `<svg class="band" viewBox="0 0 200 14" aria-hidden="true"></svg>`;
  const at = (value: number) => round(clamp(value, 0, 1) * 196 + 2);
  const low = measure.at_least ?? 0;
  const high = measure.at_most ?? 1;
  const band = measure.at_least === null && measure.at_most === null ? ""
    : `<rect class="target" x="${at(low)}" width="${round(at(high) - at(low))}" y="2" height="10" rx="2"/>`;
  return `<svg class="band ${measure.status}" viewBox="0 0 200 14" aria-hidden="true"><rect class="axis" x="2" width="196" y="6" height="2"/>`
    + `${band}<rect class="mark" x="${round(at(measure.value) - 2)}" width="4" y="0" height="14" rx="1"/></svg>`;
}

/** Clustering variants: unassigned share against validity; size is the topic count, the ring is the one used. */
export function drawSweep(sweep: readonly SweepRow[], target: QualityMeasure | undefined): string {
  if (sweep.length === 0) return "";
  const validity = sweep.map(row => row.relative_validity ?? 0);
  const low = Math.min(0, ...validity), high = Math.max(0.5, ...validity);
  const widest = Math.max(0.5, ...sweep.map(row => row.outlier_share));
  const most = Math.max(1, ...sweep.map(row => row.topics));
  const x = (value: number) => round(50 + value / widest * 490);
  const y = (value: number) => round(220 - (value - low) / (high - low) * 200);
  const shade = target?.at_least != null && target.at_most != null
    ? `<rect class="target" x="${x(target.at_least)}" y="20" width="${round(x(target.at_most) - x(target.at_least))}" height="200"/>` : "";
  const points = sweep.map((row, index) => {
    const r = round(5 + 12 * Math.sqrt(row.topics / most));
    return `<circle cx="${x(row.outlier_share)}" cy="${y(row.relative_validity ?? 0)}" r="${r}" class="${index === 0 ? "used" : "variant"}">`
      + `<title>min cluster ${row.min_cluster_size}, min samples ${row.min_samples}: ${row.topics} topics, ${percent(row.outlier_share)} unassigned</title></circle>`
      + `<text x="${x(row.outlier_share)}" y="${round(y(row.relative_validity ?? 0) - r - 4)}" text-anchor="middle">${row.min_cluster_size}/${row.min_samples}</text>`;
  }).join("");
  return `<svg class="chart" viewBox="0 0 560 260" role="img" aria-label="Clustering variants">${shade}`
    + `<path class="axis" d="M50 20V220H540"/>${points}`
    + `<text x="295" y="250" text-anchor="middle">unassigned share (0 to ${percent(widest)})</text>`
    + `<text x="12" y="120" transform="rotate(-90 12 120)" text-anchor="middle">validity</text></svg>`;
}

/** Every digest's faithfulness score against the pass floor. */
export function drawScores(scores: readonly number[], floor: number): string {
  if (scores.length === 0) return "";
  const at = (value: number) => round(clamp(value, 0, 1) * 520 + 20);
  const dots = scores.map((score, index) => `<circle cx="${at(score)}" cy="${12 + (index % 5) * 9}" r="3.5" class="${score < floor ? "low" : "ok"}">`
    + `<title>${percent(score)}</title></circle>`).join("");
  return `<svg class="chart" viewBox="0 0 560 72" role="img" aria-label="Digest faithfulness scores">`
    + `<line class="floor" x1="${at(floor)}" x2="${at(floor)}" y1="4" y2="54"/>${dots}`
    + `<text x="20" y="68">0%</text><text x="${at(floor)}" y="68" text-anchor="middle">pass ${percent(floor)}</text><text x="540" y="68" text-anchor="end">100%</text></svg>`;
}
