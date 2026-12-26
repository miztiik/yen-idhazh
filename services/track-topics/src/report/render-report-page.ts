/** Which page holds the whole report: one self-contained file, five tabs, no script? */
import type { TopicMap } from "../declare-topic-contracts";
import { drawRibbon } from "./draw-report-charts";
import { iconSprite } from "./draw-report-icons";
import { dayRange, duration, escapeHtml, shortDay } from "./format-report-text";
import type { MachineFacts } from "./read-machine-facts";
import { readReportFacts } from "./read-report-facts";
import type { QualityFacts } from "./read-quality-facts";
import { renderEvents } from "./render-events-tab";
import { renderHealth } from "./render-health-tab";
import { renderLinking } from "./render-linking-section";
import { renderOverview } from "./render-overview-tab";
import { renderRun } from "./render-run-tab";
import { renderTopics } from "./render-topics-tab";
import { STYLE, TABS, type Tab } from "./style-report-page";

export function renderReportPage(
  map: TopicMap, options: { machine: MachineFacts | null; digestFloor: number; quality: QualityFacts },
): string {
  const view = readReportFacts(map);
  const tabs: Record<Tab, [string, string]> = {
    overview: ["Overview", ""],
    events: ["Events", String(view.digested.length)],
    topics: ["Topics", String(view.topics.length)],
    health: ["Health", view.watch.length === 0 ? "OK" : `${view.watch.length} to check`],
    run: ["Run", duration(view.taskMs)],
  };
  const panels: Record<Tab, string> = {
    overview: renderOverview(view),
    events: renderEvents(view),
    topics: renderTopics(view),
    health: renderHealth(view, options.digestFloor, renderLinking(options.quality)),
    run: renderRun(view, options.machine),
  };
  const built = `built ${shortDay(map.generated_at)} ${map.generated_at.slice(11, 16)} UTC`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Topic map ${escapeHtml(map.window.to)}</title><style>${STYLE}</style></head><body>${iconSprite}
<header><h1>Topic map</h1><p class="meta">${dayRange(map.window.from, map.window.to)} - ${built} - topics fitted ${shortDay(map.fitted_on)}</p>${drawRibbon(view)}</header>
${TABS.map((tab, index) => `<input type="radio" name="tab" id="tab-${tab}"${index === 0 ? " checked" : ""}>`).join("")}
<nav aria-label="Report sections">${TABS.map(tab => `<label for="tab-${tab}">${tabs[tab][0]}${tabs[tab][1] ? `<b>${tabs[tab][1]}</b>` : ""}</label>`).join("")}</nav>
<main>${TABS.map(tab => `<section class="panel" id="panel-${tab}" aria-label="${tabs[tab][0]}">${panels[tab]}</section>`).join("")}</main>
</body></html>`;
}
