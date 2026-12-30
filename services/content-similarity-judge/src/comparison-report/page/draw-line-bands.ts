/** How many wrong folds, repeats and folded stories does each line value give, under either rule? */
import { max } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { area, line } from "d3-shape";
import { count } from "../format-values";
import { foldFigures } from "../derive-report-facts";
import type { LineFigure } from "../estimate-fold-lines";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { outcomeGlyphPath } from "./draw-symbols";

const BANDS = [["wrong", "o-wrong_merge", "wrong folds", "wrong_merge"], ["repeats", "o-right", "repeats folded", "right"]] as const;

export function createLineBands(ctx: ReportContext, container: HTMLElement, choose: (value: number) => void) {
  const chart = el("div", { class: "chart line-bands" });
  container.append(chart, el("div", { class: "legend" },
    el("span", { class: "chip" }, el("span", { class: "swatch band o-wrong_merge" }), "wrong folds, range"),
    el("span", { class: "chip" }, el("span", { class: "swatch band o-right" }), "repeats folded, range"),
    el("span", { class: "chip" }, el("span", { class: "swatch ghost" }), "the other rule")));

  return (arm: "rules" | "one_line", value: number) => {
    const { page } = ctx;
    const figures = foldFigures(page, ctx.facts());
    const of = (which: string) => figures.filter(one => one.arm === which);
    const chosen = of(arm);
    const other = of(arm === "rules" ? "one_line" : "rules");
    const width = Math.max(720, ctx.widthOf(container));
    const [left, right, bandTop, bandH, storyTop, storyH] = [72, 40, 24, 230, 300, 90];
    const height = storyTop + storyH + 34;
    const x = scaleLinear([page.line_values[0]!, page.line_values.at(-1)!], [left, width - right]);
    const y = scaleLinear([0, max(figures, one => Math.max(one.wrong.high, one.repeats.high)) || 1], [bandTop + bandH, bandTop]).nice();
    const stories = scaleLinear([0, max(figures, one => one.stories) || 1], [storyTop + storyH, storyTop + 14]).nice();
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "img")
      .attr("aria-label", `Wrong folds, repeats folded and stories folded at each line under ${arm === "rules" ? "today's rules" : "one plain line"}. The table below holds every value.`);
    for (const tick of y.ticks(4)) {
      root.append("line").attr("class", "grid").attr("x1", left).attr("x2", width - right).attr("y1", y(tick)).attr("y2", y(tick));
      root.append("text").attr("class", "axis").attr("x", left - 8).attr("y", y(tick) + 4).attr("text-anchor", "end").text(count(tick));
    }
    root.append("text").attr("class", "column-title").attr("x", left).attr("y", 14).text("pairs, estimated");
    for (const tick of stories.ticks(3)) {
      root.append("line").attr("class", "grid").attr("x1", left).attr("x2", width - right).attr("y1", stories(tick)).attr("y2", stories(tick));
      root.append("text").attr("class", "axis").attr("x", left - 8).attr("y", stories(tick) + 4).attr("text-anchor", "end").text(count(tick));
    }
    root.append("text").attr("class", "column-title").attr("x", left).attr("y", storyTop + 4).text("stories folded, exact");
    for (const one of page.line_values) {
      root.append("text").attr("class", `axis${one === value ? " chosen" : ""}`).attr("x", x(one)).attr("y", height - 12)
        .attr("text-anchor", "middle").text(one.toFixed(2));
    }
    for (const [figure, tone] of BANDS) {
      const ghost = line<LineFigure>().x(one => x(one.value));
      root.append("path").attr("class", `ghost ${tone}`).attr("d", ghost.y(one => y(one[figure].low))(other));
      root.append("path").attr("class", `ghost ${tone}`).attr("d", ghost.y(one => y(one[figure].high))(other));
    }
    for (const [figure, tone, , glyph] of BANDS) {
      root.append("path").attr("class", `band ${tone}`).attr("d", area<LineFigure>().x(one => x(one.value))
        .y0(one => y(one[figure].low)).y1(one => y(one[figure].high))(chosen));
      for (const one of chosen) {
        for (const end of [one[figure].low, one[figure].high]) {
          root.append("line").attr("class", `cap ${tone}`).attr("x1", x(one.value) - 6).attr("x2", x(one.value) + 6).attr("y1", y(end)).attr("y2", y(end));
        }
      }
      const last = chosen.at(-1)!;
      root.append("path").attr("class", `end-glyph ${tone}`).attr("d", outcomeGlyphPath(glyph))
        .attr("transform", `translate(${x(last.value) + 18},${y((last[figure].low + last[figure].high) / 2)})`);
    }
    const storyLine = line<LineFigure>().x(one => x(one.value)).y(one => stories(one.stories));
    root.append("path").attr("class", "ghost stories").attr("d", storyLine(other));
    root.append("path").attr("class", "story-line").attr("d", storyLine(chosen));
    for (const one of chosen) {
      root.append("circle").attr("class", "story-dot").attr("cx", x(one.value)).attr("cy", stories(one.stories)).attr("r", 3);
      if (one.value === value || one.value === page.today) {
        root.append("text").attr("class", "row-value").attr("x", x(one.value)).attr("y", stories(one.stories) - 8).attr("text-anchor", "middle").text(count(one.stories));
      }
    }
    for (const [kind, at] of [["today", page.today], ["chosen", value]] as const) {
      root.append("line").attr("class", `reference ${kind}`).attr("x1", x(at)).attr("x2", x(at)).attr("y1", bandTop - 4).attr("y2", storyTop + storyH);
    }
    root.append("text").attr("class", "reference-label today").attr("x", x(page.today) + 4).attr("y", bandTop + 8).text(`today ${page.today.toFixed(2)}`);
    // Clicking a column moves the line there; the keyboard moves it on the line's own handle.
    const step = (width - left - right) / Math.max(1, page.line_values.length - 1);
    for (const one of page.line_values) {
      root.append("rect").attr("class", "column-hit").attr("x", x(one) - step / 2).attr("y", bandTop).attr("width", step)
        .attr("height", storyTop + storyH - bandTop).on("click", () => choose(one));
    }
    redraw(chart, ...holder.childNodes);
  };
}
