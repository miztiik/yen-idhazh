/** Which of the compared judges is faster on a CPU they share? */
import { max } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { count, shortCpu } from "../format-values";
import { summarizeSeconds } from "../score-judges";
import { el, redraw } from "./build-elements";
import { chosenClaim, citeClass } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { cpuOf, sharedCpu } from "./draw-reading-seconds";
import { judgePath } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

export function createSpeedLead(ctx: ReportContext, container: HTMLElement) {
  const title = el("h2");
  const note = el("p", { class: "note" });
  const chart = el("div", { class: "chart speed-lead" });
  container.append(el("section", { class: "card", "data-evidence": true }, title, note, chart));
  const refresh = roveMarks(chart);

  return () => {
    const { page, tip } = ctx;
    const arm = ctx.facts().primaryArm;
    const readings = page.readings.filter(one => one.arm === arm && one.seconds !== null);
    const cpu = sharedCpu(readings);
    title.textContent = cpu === null ? "Seconds a reading" : `Seconds a reading on the same CPU, ${cpu}`;
    note.textContent = `The median of each judge's readings on that CPU under the ${page.arms[arm]!.label}.`;
    const rows = page.arms[arm]!.judges
      .map(judge => ({ judge, seconds: summarizeSeconds(readings.filter(one => one.judge === judge && cpuOf(one) === cpu)) }))
      .sort((a, b) => (a.seconds?.median ?? Infinity) - (b.seconds?.median ?? Infinity));
    const claim = chosenClaim(ctx);
    const cited = new Set((claim?.tab === "speed" ? claim.numbers : []).flatMap(number => number.metric === "median_seconds"
      && number.judge !== null && number.cpu !== null && shortCpu(number.cpu) === cpu && (number.arm ?? arm) === arm ? [number.judge] : []));
    const width = Math.max(720, ctx.widthOf(chart));
    const [labelW, endW, rowH] = [230, 190, 46];
    const x = scaleLinear([0, max(rows, row => row.seconds?.median ?? 0) || 1], [labelW, width - endW]);
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", rows.length * rowH + 4).attr("role", "group")
      .attr("aria-label", "Median seconds a reading for each judge on the same CPU. Arrow keys walk the bars.");
    const grow = ctx.firstDraw("speed-lead");
    rows.forEach((row, index) => {
      const judge = page.judges[row.judge]!;
      const y = index * rowH;
      const group = root.append("g").attr("class", `row j${row.judge % 5}`);
      group.append("rect").attr("class", "row-tint").attr("x", 0).attr("y", y + 3).attr("width", width).attr("height", rowH - 6).attr("rx", 8);
      group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 7)).attr("transform", `translate(14,${y + rowH / 2})`);
      group.append("text").attr("class", "row-label").attr("x", 30).attr("y", y + rowH / 2 + 5).text(judge.short);
      if (!row.seconds) {
        group.append("text").attr("class", "row-note").attr("x", labelW).attr("y", y + rowH / 2 + 4).text("no readings on this CPU");
        return;
      }
      const label = `${judge.short}: median ${count(row.seconds.median)} s over ${row.seconds.n} readings on ${cpu}`;
      const mark = group.append("g").attr("class", `mark lead${grow ? " grow" : ""}${citeClass(cited.size > 0, cited.has(row.judge))}`)
        .attr("data-row", index).attr("data-x", 0).attr("data-key", `lead:${judge.key}`).attr("role", "img").attr("aria-label", label);
      mark.append("rect").attr("x", labelW).attr("y", y + 10).attr("width", Math.max(2, x(row.seconds.median) - labelW))
        .attr("height", rowH - 20).attr("rx", 5);
      const end = group.append("text").attr("class", "end-label").attr("x", x(row.seconds.median) + 10).attr("y", y + rowH / 2 + 7);
      end.append("tspan").attr("class", "lead-value").text(`${count(row.seconds.median)} s`);
      end.append("tspan").attr("class", "row-note").attr("dx", 10).text(`${row.seconds.n} readings`);
      tip.hint(mark.node()!, () => [el("strong", {}, judge.name), el("span", {}, label)]);
    });
    redraw(chart, ...holder.childNodes);
    refresh();
  };
}
