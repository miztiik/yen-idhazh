/** What does a wrong merge cost against a missed repeat, which judge costs least, and where does that change? */
import { askedCases, breakEven, countReadings, pickJudge, readingsOf, tallyCases } from "../score-judges";
import { el, redraw, segmented } from "./build-elements";
import { familyName } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { outcomeRows } from "./draw-outcome-bars";

const [MIN, MAX] = [1, 10];
const times = (cost: number) => `${+cost.toFixed(1)}x`;

/** Merge costs at which a complete judge and the reference judge swap places, on the pairs both answered. */
function passings(ctx: ReportContext, reference: number) {
  const { page } = ctx;
  const facts = ctx.facts();
  const arm = facts.primaryArm;
  const complete = (judge: number) => page.arms[arm]!.judges.includes(judge)
    && countReadings(readingsOf(page, arm, judge)).pending === 0;
  if (!complete(reference)) return [];
  return page.arms[arm]!.judges.filter(judge => judge !== reference && complete(judge)).flatMap(judge => {
    const shared = askedCases(page, facts, arm, judge, "pair").filter(one =>
      facts.reading(arm, judge, one)?.verdict != null && facts.reading(arm, reference, one)?.verdict != null);
    const { weighted } = ctx.view.get();
    const flip = breakEven(tallyCases(page, facts, arm, reference, shared, weighted),
      tallyCases(page, facts, arm, judge, shared, weighted));
    if (!flip || flip.cost <= MIN || flip.cost >= MAX) return [];
    const [winner, loser] = flip.above === "challenger" ? [judge, reference] : [reference, judge];
    return [{ cost: flip.cost, label: `${times(flip.cost)} ${familyName(page, winner)} passes ${familyName(page, loser)}` }];
  }).sort((a, b) => a.cost - b.cost);
}

/** Built once so the slider keeps focus while the chart redraws; returns its update. */
export function createCostControls(ctx: ReportContext, container: HTMLElement) {
  const slider = el("input", {
    type: "range", min: MIN, max: MAX, step: 0.1, id: "merge-cost", "data-key": "merge-cost",
    on: { input: () => ctx.view.set({ mergeCost: Number(slider.value) }) },
  });
  const value = el("output", { for: "merge-cost" });
  const unitName = el("span");
  const marks = el("div", { class: "slider-marks" });
  const live = el("p", { class: "cheapest-line", "aria-live": "polite" });
  const unit = el("div");
  container.append(el("div", { class: "cost-controls" },
    el("label", { for: "merge-cost" }, "A wrong merge costs as much as ", value, unitName), unit),
  el("div", { class: "slider" }, slider, marks), live,
  el("p", { class: "note" }, "Cost = missed repeats + wrong merges x that weight; the lowest is best."));

  return () => {
    const { page } = ctx;
    const { mergeCost, weighted } = ctx.view.get();
    slider.value = String(mergeCost);
    value.textContent = String(+mergeCost.toFixed(1));
    unitName.textContent = mergeCost === 1 ? " missed repeat" : " missed repeats";
    redraw(unit, segmented("Count", [["count", "Count pairs"], ["weigh", "Weigh by pairs stood for"]],
      weighted ? "weigh" : "count", choice => ctx.view.set({ weighted: choice === "weigh" })));

    const compared = outcomeRows(ctx).filter(row => row.comparable);
    // Half-read judges would make "costs least" a guess.
    const rows = compared.every(row => row.counts.pending === 0) ? compared : [];
    const low = Math.min(...rows.map(row => row.cost));
    const cheapest = rows.filter(row => row.cost === low).map(row => row.judge);
    const { leader } = pickJudge(page, ctx.facts());
    live.textContent = cheapest.length === 0 ? "" : `At ${times(mergeCost)}, `
      + `${cheapest.map(judge => familyName(page, judge)).join(" and ")} ${cheapest.length > 1 ? "cost" : "costs"} least.`
      + (leader === null || cheapest.includes(leader) ? "" : " The headline counts every error alike.");

    const reference = leader ?? cheapest[0];
    const found = reference === undefined ? [] : passings(ctx, reference);
    const width = Math.max(320, ctx.widthOf(container));
    // A label that would run into the one before it drops a row; its tick line reaches down to it.
    const rowEnds: number[] = [];
    redraw(marks, ...found.map(one => {
      const at = (one.cost - MIN) / (MAX - MIN);
      const size = one.label.length * 6.5 + 12;
      const x = 8 + at * (width - 16);
      const fromEnd = x + size > width;
      const start = fromEnd ? x - size : x;
      const free = rowEnds.findIndex(end => end + 8 <= start);
      const row = free < 0 ? rowEnds.length : free;
      rowEnds[row] = start + size;
      const mark = el("span", { class: fromEnd ? "slider-mark from-end" : "slider-mark" }, one.label);
      mark.style.setProperty("--at", String(at));
      mark.style.setProperty("--row", String(row));
      return mark;
    }));
    marks.style.setProperty("--rows", String(rowEnds.length));
  };
}
