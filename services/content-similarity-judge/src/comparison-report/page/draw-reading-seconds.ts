/** How long did each reading take on each CPU, and was its answer right? */
import { max, quantile } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import type { PageReading } from "../declare-report-page";
import { count, shortCpu } from "../format-values";
import { gradeVerdict, OUTCOME_WORDS, verdictWord } from "../grade-reading";
import { summarizeSeconds } from "../score-judges";
import { el, redraw } from "./build-elements";
import { chosenClaim, citeClass, citedCpuRows } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { caseTitles, outcomeChip } from "./draw-reading-parts";
import { judgePath } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

export const cpuOf = (one: PageReading) => one.cpu === null ? "unknown CPU" : shortCpu(one.cpu);

/** The CPU most judges ran on, then the one with the most readings. */
export function sharedCpu(readings: readonly PageReading[]): string | null {
  const judges = new Map<string, Set<number>>();
  const counts = new Map<string, number>();
  for (const one of readings) {
    if (one.seconds === null || one.cpu === null) continue;
    const cpu = cpuOf(one);
    judges.set(cpu, (judges.get(cpu) ?? new Set()).add(one.judge));
    counts.set(cpu, (counts.get(cpu) ?? 0) + 1);
  }
  return [...judges.keys()].sort((a, b) => judges.get(b)!.size - judges.get(a)!.size || counts.get(b)! - counts.get(a)!)[0] ?? null;
}

/** A CPU every one of these judges ran on: the tab's shared CPU when it is one, else the busiest they all ran on. */
export function pairedCpu(readings: readonly PageReading[], judges: readonly number[]): string | null {
  const ran = (cpu: string, judge: number) => readings.some(one => one.judge === judge && one.seconds !== null && cpuOf(one) === cpu);
  const everyone = (cpu: string) => judges.every(judge => ran(cpu, judge));
  const overall = sharedCpu(readings);
  return overall !== null && everyone(overall) ? overall
    : sharedCpu(readings.filter(one => judges.includes(one.judge) && one.cpu !== null && everyone(cpuOf(one))));
}

export function createReadingSeconds(ctx: ReportContext, container: HTMLElement) {
  const chart = el("div", { class: "chart seconds-strip" });
  const note = el("p", { class: "note" });
  container.append(el("section", { class: "card" }, el("h2", {}, "Seconds per reading"), note, chart,
    el("div", { class: "legend" }, ...(["right", "missed_repeat", "wrong_merge", "unruled"] as const).map(outcomeChip))));
  const refresh = roveMarks(chart);

  return (arm: number, only: string | null) => {
    const { page, tip } = ctx;
    const facts = ctx.facts();
    const read = page.readings.filter(one => one.arm === arm && one.seconds !== null);
    const shown = only === null ? read : read.filter(one => cpuOf(one) === only);
    note.textContent = only === null ? "One dot per reading, grouped by the CPU the runner gave it."
      : `Only readings on ${only}.`;
    const judges = [...page.arms[arm]!.judges].sort((a, b) => a - b);
    type Row = { judge: number; cpu: string | null; first: boolean; dots: PageReading[] };
    const rows: Row[] = judges.flatMap((judge): Row[] => {
      const own = shown.filter(one => one.judge === judge);
      const cpus = [...new Set(own.map(cpuOf))].sort();
      return cpus.length === 0 ? [{ judge, cpu: null, first: true, dots: [] }]
        : cpus.map((cpu, at) => ({ judge, cpu, first: at === 0,
          dots: own.filter(one => cpuOf(one) === cpu).sort((a, b) => a.seconds! - b.seconds!) }));
    });
    const width = Math.max(720, ctx.widthOf(chart));
    const [labelW, rightW, rowH, groupGap, top] = [300, 90, 24, 10, 30];
    const x = scaleLinear([0, max(shown, one => one.seconds!) || 1], [labelW, width - rightW]).nice();
    const rowY: number[] = [];
    let below = top;
    for (const row of rows) {
      const y = below + (row.first && below > top ? groupGap : 0);
      rowY.push(y);
      below = y + rowH;
    }
    const height = (rowY.at(-1) ?? top) + rowH + 28;
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", "Seconds per reading for each judge and CPU. Arrow keys walk the dots; Enter opens the pair.");
    for (const tick of x.ticks(5)) {
      root.append("line").attr("class", "grid").attr("x1", x(tick)).attr("x2", x(tick)).attr("y1", top - 6).attr("y2", height - 24);
      root.append("text").attr("class", "axis").attr("x", x(tick)).attr("y", height - 8).attr("text-anchor", "middle").text(`${count(tick)} s`);
    }
    const baseline = facts.current === null ? null : summarizeSeconds(shown.filter(one => one.judge === facts.current));
    if (baseline) {
      root.append("line").attr("class", "reference current").attr("x1", x(baseline.median)).attr("x2", x(baseline.median))
        .attr("y1", top - 10).attr("y2", height - 24);
      root.append("text").attr("class", "reference-label current").attr("x", x(baseline.median) + 4).attr("y", 14)
        .text(`today's judge, median ${count(baseline.median)} s`);
    }
    const claim = chosenClaim(ctx);
    // The claim's CPU rows, when its numbers are about the prompt shown.
    const cited = claim?.tab === "speed" && (claim.filter.arm ?? claim.numbers[0]?.arm ?? facts.primaryArm) === arm
      ? citedCpuRows(claim) : new Set<string>();
    const citing = rows.some(row => row.cpu !== null && cited.has(`${row.judge}:${row.cpu}`));
    rows.forEach((row, index) => {
      const y = rowY[index]!;
      const judge = page.judges[row.judge]!;
      const group = root.append("g")
        .attr("class", `strip-row j${row.judge % 5}${citeClass(citing, row.cpu !== null && cited.has(`${row.judge}:${row.cpu}`))}`);
      group.append("rect").attr("class", "row-tint").attr("x", 0).attr("y", y - 1).attr("width", width).attr("height", rowH - 2).attr("rx", 4);
      if (row.first) {
        group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 6)).attr("transform", `translate(12,${y + 11})`);
        group.append("text").attr("class", "row-label").attr("x", 24).attr("y", y + 15).text(judge.short);
      }
      group.append("text").attr("class", "row-note").attr("x", labelW - 10).attr("y", y + 15).attr("text-anchor", "end")
        .text(row.cpu === null ? `no readings${only ? ` on ${only}` : ""}` : `${row.cpu}, ${row.dots.length}`);
      group.append("line").attr("class", "lane").attr("x1", labelW).attr("x2", width - rightW).attr("y1", y + 11).attr("y2", y + 11);
      if (row.dots.length === 0) return;
      const caseList = row.dots.map(one => one.case);
      row.dots.forEach((one, at) => {
        const truth = facts.truth[one.case]!;
        const outcome = gradeVerdict(one.verdict, truth);
        const jitter = ((at * 7919) % 13) - 6;
        const answer = facts.sealed[one.case] ? "answer sealed until you rule"
          : `${one.verdict === null ? "no answer" : verdictWord(one.verdict)}${truth === null ? "" : `, ${OUTCOME_WORDS[outcome]}`}`;
        const dot = group.append("circle").attr("class", `mark dot o-${facts.sealed[one.case] ? "unruled" : outcome}`)
          .attr("cx", x(one.seconds!)).attr("cy", y + 11 + jitter * 0.9).attr("r", 3.2)
          .attr("data-row", index).attr("data-x", one.seconds!).attr("data-key", `dot:${row.judge}:${one.case}`)
          .attr("role", "button").attr("aria-label", `${judge.short}, ${count(one.seconds!)} s, ${answer}`)
          .on("click", () => ctx.openPair(one.case, caseList));
        tip.hint(dot.node()!, () => [el("strong", {}, judge.name), el("span", { class: "tip-title" }, caseTitles(page, one.case)[0]),
          el("span", {}, `${count(one.seconds!)} s on ${row.cpu}`),
          el("span", {}, `${one.prompt_tokens === null ? "?" : count(one.prompt_tokens)} prompt + ${one.completion_tokens === null ? "?" : count(one.completion_tokens)} answer tokens`),
          el("span", {}, answer)]);
      });
      const median = quantile(row.dots.map(one => one.seconds!), 0.5)!;
      group.append("line").attr("class", "median-tick").attr("x1", x(median)).attr("x2", x(median)).attr("y1", y + 1).attr("y2", y + 21);
      group.append("text").attr("class", "row-value").attr("x", width - rightW + 8).attr("y", y + 15).text(`${count(median)} s`);
    });
    root.append("text").attr("class", "column-title").attr("x", width - rightW + 8).attr("y", 14).text("median");
    redraw(chart, ...holder.childNodes);
    refresh();
  };
}
