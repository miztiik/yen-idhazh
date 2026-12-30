/** The verdict tab: which judge, why, what the assistant says, and where each judge went wrong. */
import { count } from "../format-values";
import { el, redraw } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { analysisCard, clearEvidence } from "./draw-claims";
import { createCostControls } from "./draw-cost-controls";
import { drawHero } from "./draw-hero";
import { createJudgeTable } from "./draw-judge-table";
import { createOutcomeBars, OUTCOMES } from "./draw-outcome-bars";
import { createPairStrip } from "./draw-pair-strip";
import { outcomeChip } from "./draw-reading-parts";

export function createVerdictView(ctx: ReportContext, panel: HTMLElement): View {
  const head = el("div");
  const chartSlot = el("div", { "data-evidence": true });
  const controls = el("div");
  const clear = el("button", { type: "button", class: "clear", "data-key": "clear",
    on: { click: () => clearEvidence(ctx) } }, "Clear selection");
  const baseline = el("span", { class: "note" });
  const hero = el("section", { class: "card hero", "aria-label": "Which judge" }, head,
    el("div", { class: "chart-head" }, el("h2", {}, "Every judge on your ruled pairs"), clear),
    controls, chartSlot,
    el("div", { class: "legend" }, ...OUTCOMES.map(outcomeChip), baseline));
  const analysis = el("div");
  const strip = el("section", { class: "card" });
  const table = el("div");
  panel.append(hero, strip, analysis, table);
  const costs = createCostControls(ctx, controls);
  const bars = createOutcomeBars(ctx, chartSlot);
  const pairs = createPairStrip(ctx, strip, bars.light);
  const details = createJudgeTable(ctx, table);

  return () => {
    const { judge, outcome, claim } = ctx.view.get();
    redraw(head, drawHero(ctx));
    costs();
    const { alwaysSame } = bars.draw();
    baseline.textContent = alwaysSame === null ? "" : `Always answering "same" would score ${count(alwaysSame)}.`;
    clear.hidden = judge === null && outcome === null && claim === null;
    redraw(analysis, analysisCard(ctx));
    pairs();
    details();
  };
}
