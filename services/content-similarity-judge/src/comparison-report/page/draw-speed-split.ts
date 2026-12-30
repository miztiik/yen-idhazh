/** What does a reading cost: prompt and answer seconds, tokens per second, and runner time? */
import { max, quantile } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { count, decimal, duration } from "../format-values";
import { medianTokenRate, summarizeSeconds } from "../score-judges";
import type { PageReading } from "../declare-report-page";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { cpuOf } from "./draw-reading-seconds";
import { judgePath } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

const median = (values: number[]) => values.length ? quantile(values.sort((a, b) => a - b), 0.5)! : null;

/** Medians of the server's own prompt and generation times, when the run recorded them. */
function split(readings: readonly PageReading[]) {
  const timed = readings.flatMap(one => one.timings?.prompt_ms != null && one.timings.predicted_ms != null ? [one.timings] : []);
  if (timed.length === 0) return null;
  return {
    prompt: median(timed.map(one => one.prompt_ms! / 1000))!,
    answer: median(timed.map(one => one.predicted_ms! / 1000))!,
    promptRate: medianTokenRate(readings, "prompt"),
    answerRate: medianTokenRate(readings, "predicted"),
  };
}

export function createSpeedSplit(ctx: ReportContext, container: HTMLElement) {
  const chart = el("div", { class: "chart speed-split" });
  container.append(el("section", { class: "card" }, el("h2", {}, "Median time per reading, and what it costs"), chart,
    el("div", { class: "legend" }, el("span", { class: "chip" }, el("span", { class: "swatch split-prompt" }), "reading the prompt"),
      el("span", { class: "chip" }, el("span", { class: "swatch split-answer" }), "thinking and answering"),
      el("span", { class: "chip" }, el("span", { class: "swatch split-whole" }), "whole reading, split not recorded"),
      el("span", { class: "chip" }, el("span", { class: "swatch median-mark" }), "median whole reading (the two parts' medians need not add up to it)"))));
  const refresh = roveMarks(chart);

  return (arm: number, only: string | null) => {
    const { page, tip } = ctx;
    const judges = [...page.arms[arm]!.judges].sort((a, b) => a - b);
    const rows = judges.map(judge => {
      const readings = page.readings.filter(one => one.arm === arm && one.judge === judge && one.seconds !== null
        && (only === null || cpuOf(one) === only));
      return { judge, readings, seconds: summarizeSeconds(readings), split: split(readings) };
    }).sort((a, b) => (a.seconds?.median ?? Infinity) - (b.seconds?.median ?? Infinity));
    const width = Math.max(720, ctx.widthOf(container));
    const [labelW, rightW, rowH, top] = [230, 370, 52, 8];
    const longest = max(rows, row => Math.max(row.seconds?.median ?? 0, row.split ? row.split.prompt + row.split.answer : 0)) || 1;
    const x = scaleLinear([0, longest], [labelW, width - rightW]).nice();
    const height = top + rows.length * rowH + 26;
    const grow = ctx.firstDraw("speed-split");
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", "Median seconds per reading for each judge. Arrow keys walk the bars.");
    for (const tick of x.ticks(5)) {
      root.append("line").attr("class", "grid").attr("x1", x(tick)).attr("x2", x(tick)).attr("y1", top).attr("y2", height - 22);
      root.append("text").attr("class", "axis").attr("x", x(tick)).attr("y", height - 6).attr("text-anchor", "middle").text(`${count(tick)} s`);
    }
    rows.forEach((row, index) => {
      const judge = page.judges[row.judge]!;
      const y = top + index * rowH;
      const group = root.append("g").attr("class", `split-row j${row.judge % 5}`);
      group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 6)).attr("transform", `translate(12,${y + 20})`);
      group.append("text").attr("class", "row-label").attr("x", 24).attr("y", y + 25).text(judge.short);
      group.append("rect").attr("class", "track").attr("x", labelW).attr("y", y + 10).attr("width", x.range()[1]! - labelW).attr("height", 20).attr("rx", 4);
      if (!row.seconds) {
        group.append("text").attr("class", "row-note").attr("x", labelW + 8).attr("y", y + 25).text("no readings");
        return;
      }
      const parts = row.split ? [["split-prompt", row.split.prompt], ["split-answer", row.split.answer]] as const
        : [["split-whole", row.seconds.median]] as const;
      const bars = group.append("g").attr("class", `mark bar${grow ? " grow" : ""}`).attr("data-row", index).attr("data-x", 0)
        .attr("data-key", `speed:${judge.key}`).attr("role", "img");
      let from = 0;
      for (const [kind, value] of parts) {
        bars.append("rect").attr("class", kind).attr("x", x(from)).attr("y", y + 10).attr("width", Math.max(1, x(from + value) - x(from))).attr("height", 20).attr("rx", 4);
        from += value;
      }
      const rates = row.split
        ? `prompt ${row.split.promptRate === null ? "?" : decimal(row.split.promptRate)} tokens/s, answer ${row.split.answerRate === null ? "?" : decimal(row.split.answerRate)} tokens/s`
        : "prompt and answer split not recorded";
      const cost = `${duration(row.seconds.total)} total, ${count(row.seconds.mean * 100 / 60)} runner-min per 100 readings`;
      const parted = row.split ? `median prompt ${count(row.split.prompt)} s, answer ${count(row.split.answer)} s` : null;
      bars.attr("aria-label", [`${judge.short}: median ${count(row.seconds.median)} s`, parted, cost, rates].filter(Boolean).join(", "));
      if (row.split) {
        bars.append("line").attr("class", "median-tick").attr("x1", x(row.seconds.median)).attr("x2", x(row.seconds.median))
          .attr("y1", y + 6).attr("y2", y + 34);
      }
      group.append("text").attr("class", "end-label").attr("x", x(Math.max(from, row.seconds.median)) + 8).attr("y", y + 25)
        .text(`${count(row.seconds.median)} s`);
      group.append("text").attr("class", "row-note").attr("x", width - rightW + 50).attr("y", y + 18).text(cost);
      group.append("text").attr("class", "row-note").attr("x", width - rightW + 50).attr("y", y + 36).text(rates);
      tip.hint(bars.node()!, () => [el("strong", {}, judge.name), el("span", {}, `median ${count(row.seconds!.median)} s, p95 ${count(row.seconds!.p95)} s over ${row.seconds!.n} readings`),
        parted ? el("span", {}, parted) : null, el("span", {}, cost), el("span", {}, rates)]);
    });
    redraw(chart, ...holder.childNodes);
    refresh();
  };
}
