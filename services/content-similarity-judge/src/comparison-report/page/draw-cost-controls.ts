/** How much does a wrong merge cost against a missed repeat, and at what cost does the order of judges flip? */
import { askedCases, breakEven, countReadings, readingsOf, tallyCases } from "../score-judges";
import { el, redraw, segmented } from "./build-elements";
import type { ReportContext } from "./declare-report-context";

const [MIN, MAX] = [1, 10];
const at = (cost: number) => `${(100 * (cost - MIN) / (MAX - MIN)).toFixed(1)}%`;

/** Where each complete judge's order against today's judge changes, on the pairs both answered. */
function crossings(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const arm = facts.primaryArm;
  const current = facts.current;
  if (current === null || !page.arms[arm]!.judges.includes(current)) return [];
  return page.arms[arm]!.judges.filter(judge => judge !== current
    && countReadings(readingsOf(page, arm, judge)).pending === 0).flatMap(judge => {
    const shared = askedCases(page, facts, arm, judge, "pair").filter(one =>
      facts.reading(arm, judge, one)?.verdict != null && facts.reading(arm, current, one)?.verdict != null);
    const flip = breakEven(tallyCases(page, facts, arm, current, shared, ctx.view.get().weighted),
      tallyCases(page, facts, arm, judge, shared, ctx.view.get().weighted));
    return flip && flip.cost > MIN && flip.cost < MAX ? [{ judge, current, ...flip }] : [];
  }).sort((a, b) => a.cost - b.cost);
}

/** Built once so the slider keeps focus while the chart redraws; returns its update. */
export function createCostControls(ctx: ReportContext, container: HTMLElement) {
  const slider = el("input", {
    type: "range", min: MIN, max: MAX, step: 0.1, id: "merge-cost", "data-key": "merge-cost",
    on: { input: () => ctx.view.set({ mergeCost: Number(slider.value) }) },
  });
  const value = el("output", { for: "merge-cost" });
  const marks = el("div", { class: "slider-marks", "aria-hidden": "true" });
  const note = el("p", { class: "crossings" });
  const unit = el("div");
  container.append(el("div", { class: "cost-controls" },
    el("label", { for: "merge-cost" }, "A wrong merge costs as much as ", value, " missed repeats"),
    el("div", { class: "slider" }, slider, marks), unit), note);

  return () => {
    const { mergeCost, weighted } = ctx.view.get();
    slider.value = String(mergeCost);
    value.textContent = mergeCost.toFixed(1);
    redraw(unit, segmented("Count", [["count", "Count pairs"], ["weigh", "Weigh by pairs stood for"]],
      weighted ? "weigh" : "count", choice => ctx.view.set({ weighted: choice === "weigh" })));
    const found = crossings(ctx);
    const name = (judge: number) => ctx.page.judges[judge]!.short;
    // A mark close to the one before it drops to a second row so both stay readable.
    let last = -Infinity;
    let low = false;
    redraw(marks, ...found.map(one => {
      low = one.cost - last < 1 ? !low : false;
      last = one.cost;
      const mark = el("span", { class: `slider-mark j${one.judge % 5}${low ? " low" : ""}` }, `${one.cost.toFixed(1)}x`);
      mark.style.left = at(one.cost);
      return mark;
    }));
    const current = found[0] ? name(found[0].current) : "";
    note.textContent = found.length === 0 ? "" : `Cheaper than ${current} once a wrong merge costs over: `
      + `${found.filter(one => one.above === "challenger").map(one => `${name(one.judge)} ${one.cost.toFixed(1)}x`).join(", ") || "none"}`
      + `${found.some(one => one.above === "current")
        ? `. ${current} is cheaper than these above: ${found.filter(one => one.above === "current")
          .map(one => `${name(one.judge)} ${one.cost.toFixed(1)}x`).join(", ")}` : ""}.`;
  };
}
