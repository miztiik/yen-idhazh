/** How many ruled pairs did each judge get right, miss or wrongly merge, against always-same and today's judge? */
import { max } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { amount, count } from "../format-values";
import { OUTCOME_WORDS } from "../grade-reading";
import {
  askedCases, countReadings, plantedResult, readingsOf, summarizeSeconds, tallyCases, withoutMirrored,
} from "../score-judges";
import { el, redraw } from "./build-elements";
import { chosenClaim, citeClass, citedSegments } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { cpuOf, pairedCpu } from "./draw-reading-seconds";
import { judgePath, outcomeGlyphPath } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

export const OUTCOMES = ["right", "missed_repeat", "wrong_merge", "unread"] as const;

/** One row per judge: the compared prompt's judges cheapest first, then judges only an older prompt read. */
export function outcomeRows(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const { mergeCost, weighted } = ctx.view.get();
  return page.judges.map((_, judge) => {
    const comparable = page.arms[facts.primaryArm]!.judges.includes(judge);
    const arm = comparable ? facts.primaryArm
      : Math.max(...page.arms.flatMap((one, at) => one.judges.includes(judge) ? [at] : []));
    const cases = askedCases(page, facts, arm, judge, "pair");
    const tally = tallyCases(page, facts, arm, judge, cases, weighted);
    const kept = withoutMirrored(page, cases);
    const readings = readingsOf(page, arm, judge);
    const known = askedCases(page, facts, arm, judge, "known");
    return {
      judge, arm, comparable, cases, tally,
      plain: kept.length < cases.length ? tallyCases(page, facts, arm, judge, kept, weighted) : null,
      known: tallyCases(page, facts, arm, judge, known), planted: plantedResult(page, facts, arm, judge),
      readings, counts: countReadings(readings),
      cost: tally.missed_repeat + mergeCost * tally.wrong_merge,
    };
  }).sort((a, b) => Number(b.comparable) - Number(a.comparable)
    || Number(a.counts.pending > 0) - Number(b.counts.pending > 0) || a.cost - b.cost || b.tally.right - a.tally.right);
}

export function createOutcomeBars(ctx: ReportContext, container: HTMLElement) {
  const chart = el("div", { class: "chart outcome-bars" });
  container.append(chart);
  const refresh = roveMarks(chart);

  function draw() {
    const { page, view, tip } = ctx;
    const facts = ctx.facts();
    const { weighted, mergeCost, judge: chosen, outcome: chosenOutcome } = view.get();
    const claim = chosenClaim(ctx);
    const cited = claim ? citedSegments(claim, facts.primaryArm) : new Set<string>();
    const rows = outcomeRows(ctx);
    const compared = rows.filter(row => row.comparable);
    // A cost is only cheapest once every compared judge has read everything.
    const cheapest = compared.every(row => row.counts.pending === 0) ? Math.min(...compared.map(row => row.cost)) : null;
    // Seconds on one CPU, as the tiles show them: medians over mixed CPUs compare machines, not judges.
    const cpu = pairedCpu(page.readings.filter(one => one.arm === facts.primaryArm), compared.map(row => row.judge));
    const median = (row: (typeof rows)[number]) =>
      summarizeSeconds(cpu === null ? row.readings : row.readings.filter(one => cpuOf(one) === cpu))?.median ?? null;
    const width = Math.max(720, ctx.widthOf(container));
    const wide = width >= 1040;
    const columns: string[][] = [[`cost at ${mergeCost.toFixed(1)}x`],
      ...wide ? [["median s", cpu ?? "all CPUs"], ["known right"], ["planted"]] : []];
    const [labelW, endW, columnW, rowH, top] = [
      Math.max(230, Math.min(360, 40 + 7.6 * max(page.judges, judge => judge.name.length)!)), 188, 86, 50, 46];
    const barsW = width - labelW - endW - columnW * columns.length - 12;
    const total = max(rows, row => row.tally.total) || 1;
    const x = scaleLinear([0, total], [labelW, labelW + barsW]);
    const firstOld = rows.findIndex(row => !row.comparable);
    const dividerH = firstOld > 0 ? 40 : 0;
    const y = (at: number) => top + at * rowH + (firstOld > 0 && at >= firstOld ? dividerH : 0);
    const height = y(rows.length - 1) + rowH + 30;
    const grow = ctx.firstDraw("outcome-bars");

    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height)
      .attr("viewBox", `0 0 ${width} ${height}`).attr("role", "group")
      .attr("aria-label", "Ruled pairs by outcome for each judge. Arrow keys walk the bars; Enter filters the pairs.");

    const bottom = height - 26;
    for (const tick of x.ticks(5)) {
      root.append("line").attr("class", "grid").attr("x1", x(tick)).attr("x2", x(tick)).attr("y1", top - 4).attr("y2", bottom);
      root.append("text").attr("class", "axis").attr("x", x(tick)).attr("y", height - 10).attr("text-anchor", "middle")
        .text(count(tick));
    }
    root.append("text").attr("class", "axis").attr("x", labelW + barsW + 8).attr("y", height - 10)
      .text(weighted ? "pairs stood for" : "ruled pairs");
    columns.forEach((lines, at) => {
      const x = labelW + barsW + endW + columnW * (at + 1);
      const title = root.append("text").attr("class", "column-title").attr("text-anchor", "end");
      lines.forEach((line, order) => title.append("tspan").attr("x", x)
        .attr("y", top - 14 - 13 * (lines.length - 1 - order)).text(line));
    });

    // Behind the rows: what a switch needs, on the compared judges' scale.
    const asked = [...new Set(compared.flatMap(row => row.cases))];
    const weight = (at: number) => weighted ? page.cases[at]!.pair!.weight : 1;
    const alwaysSame = asked.length === 0 ? null
      : asked.filter(at => facts.truth[at] === "same").reduce((sum, at) => sum + weight(at), 0);
    // A half-read current judge is no baseline yet, so the line waits for its last reading.
    const today = compared.find(row => row.judge === facts.current && row.counts.pending === 0)?.tally.right;
    const needed = today === undefined || weighted ? null : today + page.pick_margin;
    if (needed !== null && needed <= total) {
      const comparedBottom = y(compared.length - 1) + rowH - 6;
      root.append("line").attr("class", "reference switch").attr("x1", x(needed)).attr("x2", x(needed)).attr("y1", 20).attr("y2", comparedBottom);
      root.append("text").attr("class", "reference-label switch").attr("x", x(needed)).attr("y", 14)
        .attr("text-anchor", x(needed) > labelW + barsW - 80 ? "end" : "middle").text(`${count(needed)} needed to switch`);
    }

    if (firstOld > 0) {
      const at = y(firstOld) - dividerH / 2 - 4;
      const old = rows[firstOld]!;
      root.append("line").attr("class", "divider").attr("x1", 0).attr("x2", width).attr("y1", at - 10).attr("y2", at - 10);
      root.append("text").attr("class", "divider-label").attr("x", 8).attr("y", at + 8)
        .text(`Only under the ${page.arms[old.arm]!.label} (${old.cases.length} pairs): not comparable with the rows above`);
    }

    rows.forEach((row, at) => {
      const judge = page.judges[row.judge]!;
      const top0 = y(at);
      const partial = row.counts.pending > 0;
      const group = root.append("g").attr("class", `row j${row.judge % 5}${row.comparable ? "" : " incomparable"}${partial ? " partial" : ""}`);
      group.append("rect").attr("class", "row-tint").attr("x", 0).attr("y", top0 + 3).attr("width", width).attr("height", rowH - 6).attr("rx", 8);
      group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 6)).attr("transform", `translate(12,${top0 + 18})`);
      group.append("text").attr("class", "row-label").attr("x", 26).attr("y", top0 + 22).text(judge.name);
      const took = median(row);
      const summary = (where: string) => `median ${took === null ? "-" : count(took)} s${where}, known ${row.known.right} of ${row.known.total}, planted ${row.planted}`;
      const stats = summary(cpu === null ? "" : ` on ${cpu}`);
      const note = partial ? `${judge.current ? "today's judge, " : ""}partial: ${row.counts.done} of ${row.counts.scheduled} read`
        : !wide ? summary("") : judge.current ? "today's judge" : "";
      if (note) group.append("text").attr("class", "row-note").attr("x", 26).attr("y", top0 + 38).text(note);

      const clip = `outcome-row-${at}`;
      group.append("clipPath").attr("id", clip).append("rect").attr("x", x(0)).attr("y", top0 + 10)
        .attr("width", Math.max(0, x(row.tally.total) - x(0))).attr("height", 20).attr("rx", 4);
      group.append("rect").attr("class", "track").attr("x", x(0)).attr("y", top0 + 10).attr("width", barsW).attr("height", 20).attr("rx", 4);
      const bars = group.append("g").attr("clip-path", `url(#${clip})`).attr("class", grow ? "grow" : null);
      let from = 0;
      OUTCOMES.forEach((outcome, order) => {
        const size = row.tally[outcome];
        if (size <= 0) return;
        const [left, right] = [x(from), x(from + size)];
        from += size;
        const picked = chosen === judge.key && chosenOutcome === outcome;
        const marked = cited.size > 0
          ? citeClass(true, cited.has(`${row.arm}:${row.judge}:${outcome}`))
          : (chosen !== null || chosenOutcome !== null)
            && !((chosen === null || chosen === judge.key) && (chosenOutcome === null || chosenOutcome === outcome)) ? " dim" : "";
        const mark = bars.append("g").attr("class", `mark seg o-${outcome}${picked ? " picked" : ""}${marked}`)
          .attr("data-key", `${judge.key}:${outcome}`).attr("data-row", at).attr("data-x", order)
          .attr("data-judge", row.judge).attr("data-outcome", outcome).attr("role", "button")
          .attr("aria-pressed", String(picked))
          .attr("aria-label", `${judge.name}: ${count(size)} ${OUTCOME_WORDS[outcome]} of ${count(row.tally.total)}`)
          .on("click", () => view.set(picked ? { judge: null, outcome: null } : { judge: judge.key, outcome, claim: null }));
        mark.append("rect").attr("x", left).attr("y", top0 + 10).attr("width", Math.max(1, right - left - 1)).attr("height", 20);
        const room = right - left;
        if (room >= 46 && outcome !== "right") {
          mark.append("path").attr("class", "glyph").attr("d", outcomeGlyphPath(outcome)).attr("transform", `translate(${left + 13},${top0 + 20})`);
        }
        if (room >= 24) {
          mark.append("text").attr("class", "seg-label").attr("x", (left + right) / 2 + (room >= 46 && outcome !== "right" ? 8 : 0))
            .attr("y", top0 + 24.5).attr("text-anchor", "middle").text(count(size));
        }
        tip.hint(mark.node()!, () => [
          el("strong", {}, judge.name), el("span", {}, `${count(size)} ${OUTCOME_WORDS[outcome]} of ${count(row.tally.total)} ${weighted ? "pairs stood for" : "ruled pairs"}`),
          el("span", {}, `${count(row.tally.right)} right, ${count(row.tally.missed_repeat)} missed repeats, ${count(row.tally.wrong_merge)} wrong merges, ${count(row.tally.unread)} not read`),
          el("span", {}, stats), el("span", { class: "note" }, "Enter or click to see these pairs below."),
        ]);
      });

      const end = group.append("text").attr("class", "end-label").attr("x", labelW + barsW + 10).attr("y", top0 + (row.plain ? 20 : 25));
      end.append("tspan").attr("class", "end-value").text(count(row.tally.right));
      end.append("tspan").text(row.tally.unread > 0 ? ` right, ${count(row.tally.unread)} not read` : ` of ${count(row.tally.total)} right`);
      if (row.plain) {
        group.append("text").attr("class", "row-note").attr("x", labelW + barsW + 10).attr("y", top0 + 37)
          .text(`${count(row.plain.right)} of ${count(row.plain.total)} without in-prompt`);
      }
      const values = [amount(row.cost),
        ...wide ? [took === null ? "-" : count(took), `${row.known.right} of ${row.known.total}`, row.planted] : []];
      columns.forEach((_, index) => group.append("text")
        .attr("class", `column-value${index === 0 && row.comparable && row.cost === cheapest && !partial ? " cheapest" : ""}${index === 3 ? ` planted ${row.planted.replace(" ", "-")}` : ""}`)
        .attr("x", labelW + barsW + endW + columnW * (index + 1)).attr("y", top0 + 25).attr("text-anchor", "end").text(values[index]!));
    });
    redraw(chart, ...holder.childNodes);
    refresh();
    return { alwaysSame };
  }

  return {
    draw,
    /** Lights one judge's outcome while a pair's mark is pointed at. */
    light(judge: number | null, outcome: string | null) {
      for (const mark of chart.querySelectorAll(".seg")) {
        mark.classList.toggle("lit", mark.getAttribute("data-judge") === String(judge) && mark.getAttribute("data-outcome") === outcome);
      }
    },
  };
}
