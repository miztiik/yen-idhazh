/** Which answers did the newer prompt fix and which did it break, judge by judge? */
import { max } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { gradeVerdict } from "../grade-reading";
import { comparePrompts, type PromptChange } from "../score-judges";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { answerBadge, caseTitles, emptyState, inPromptChip } from "./draw-reading-parts";
import { judgePath, verdictIcon } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

const ERRORS = ["missed_repeat", "wrong_merge"] as const;
const WORDS = { missed_repeat: "missed repeats", wrong_merge: "wrong merges" };

function changes(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const [from, to] = [0, page.arms.length - 1];
  const judges = [...page.arms[to]!.judges].sort((a, b) => a - b).filter(judge => page.arms[from]!.judges.includes(judge));
  return {
    from, to,
    rows: judges.map(judge => {
      const all = comparePrompts(page, facts, from, to, judge, () => true);
      const plain = all.cases.some(at => page.cases[at]!.in_prompt !== null)
        ? comparePrompts(page, facts, from, to, judge, at => page.cases[at]!.in_prompt === null) : null;
      return { judge, all, plain };
    }),
  };
}

const moved = (change: PromptChange, side: "newly_right" | "newly_wrong") =>
  ERRORS.reduce((sum, error) => sum + change[side][error].length, 0);
const score = (change: PromptChange) => `${change.before} -> ${change.after} of ${change.cases.length}`;

/** Verdicts also change when the same prompt asks again, so a difference that small is no evidence. */
function noiseNote({ page }: ReportContext) {
  const { repeated } = page.about;
  if (repeated.length === 0) return "";
  const flipped = repeated.filter(one => one.changed > 0);
  if (flipped.length === 0) return "Asked again with the same prompt, no verdict changed.";
  const counts = flipped.map(one => `${page.judges[one.judge]!.short} ${one.changed} of ${one.total}`).join(", ");
  return `Asked again with the same prompt, some verdicts changed (${counts}), so a difference of a pair or two between prompts may be noise.`;
}

export function createPromptChanges(ctx: ReportContext, container: HTMLElement) {
  const chart = el("div", { class: "chart diverging" });
  const list = el("div", { class: "scroll-x" });
  const legend = el("div", { class: "legend" }, el("span", { class: "chip" }, el("span", { class: "swatch o-missed_repeat" }), "newly missed repeat"),
    el("span", { class: "chip" }, el("span", { class: "swatch o-wrong_merge" }), "new wrong merge"),
    el("span", { class: "chip" }, el("span", { class: "swatch fixed o-missed_repeat" }), "missed repeat fixed"),
    el("span", { class: "chip" }, el("span", { class: "swatch fixed o-wrong_merge" }), "wrong merge fixed"));
  const noise = el("p", { class: "note" });
  const section = el("section", { class: "card" }, el("h2", {}, "What the new prompt changed"), noise, chart, legend, list);
  container.append(section);
  const refresh = roveMarks(chart);

  function drawList(rows: ReturnType<typeof changes>["rows"], from: number, to: number) {
    const { page, view } = ctx;
    const facts = ctx.facts();
    const chosen = rows.find(row => page.judges[row.judge]!.key === view.get().judge) ?? rows[0]!;
    const flipped = ERRORS.flatMap(error => [...chosen.all.newly_wrong[error], ...chosen.all.newly_right[error]]);
    const judge = page.judges[chosen.judge]!;
    redraw(list, el("h3", {}, `${judge.name}: ${flipped.length} answers flipped`),
      flipped.length === 0 ? el("p", { class: "note" }, "No ruled pair changed between right and wrong.") : el("table", {},
        el("thead", {}, el("tr", {}, ...["Pair", "Your ruling", page.arms[from]!.label, page.arms[to]!.label, "Change"]
          .map(title => el("th", { scope: "col" }, title)))),
        el("tbody", {}, ...flipped.map(at => {
          const truth = facts.truth[at]!;
          const now = facts.reading(to, chosen.judge, at)!;
          const fixed = gradeVerdict(now.verdict, truth) === "right";
          return el("tr", {},
            el("td", {}, el("button", { type: "button", class: "link", "data-key": `flip:${at}`,
              on: { click: () => ctx.openPair(at, flipped) } }, caseTitles(page, at)[0]), inPromptChip(page, at)),
            el("td", {}, el("span", { class: "answer" }, verdictIcon(truth === "same" ? "YES" : "NO"), truth)),
            el("td", {}, answerBadge(facts.reading(from, chosen.judge, at))),
            el("td", {}, answerBadge(now)),
            el("td", {}, el("span", { class: fixed ? "chip good" : "chip bad" }, fixed ? "newly right" : "newly wrong")));
        }))));
  }

  return () => {
    const { page, tip, view } = ctx;
    legend.hidden = page.arms.length < 2;
    noise.textContent = page.arms.length < 2 ? "" : noiseNote(ctx);
    if (page.arms.length < 2) {
      redraw(chart, emptyState("chart", "Only one prompt has been run, so nothing has changed yet. Run the new prompt and render again."));
      redraw(list);
      return;
    }
    const { from, to, rows } = changes(ctx);
    if (rows.every(row => row.all.cases.length === 0)) {
      redraw(chart, emptyState("chart", "No ruled pair was answered under both prompts."));
      redraw(list);
      return;
    }
    const width = Math.max(720, ctx.widthOf(section));
    const [labelW, rowH, top] = [300, 62, 30];
    const half = (width - labelW) / 2;
    const zero = labelW + half;
    const most = max(rows, row => Math.max(moved(row.all, "newly_right"), moved(row.all, "newly_wrong"))) || 1;
    const x = scaleLinear([0, most], [0, half - 40]);
    const height = top + rows.length * rowH + 24;
    const grow = ctx.firstDraw("prompt-changes");
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", "Answers newly wrong to the left, newly right to the right. Arrow keys walk the bars.");
    root.append("text").attr("class", "column-title").attr("x", zero - 8).attr("y", 16).attr("text-anchor", "end").text("newly wrong");
    root.append("text").attr("class", "column-title").attr("x", zero + 8).attr("y", 16).text("newly right");
    for (const tick of x.ticks(4).filter(tick => Number.isInteger(tick) && tick > 0)) {
      for (const side of [-1, 1]) {
        root.append("line").attr("class", "grid").attr("x1", zero + side * x(tick)).attr("x2", zero + side * x(tick)).attr("y1", top).attr("y2", height - 24);
        root.append("text").attr("class", "axis").attr("x", zero + side * x(tick)).attr("y", height - 8).attr("text-anchor", "middle").text(tick);
      }
    }
    root.append("line").attr("class", "baseline").attr("x1", zero).attr("x2", zero).attr("y1", top - 6).attr("y2", height - 24);
    rows.forEach((row, at) => {
      const judge = page.judges[row.judge]!;
      const y = top + at * rowH;
      const group = root.append("g").attr("class", `row j${row.judge % 5}`);
      group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 6)).attr("transform", `translate(12,${y + 14})`);
      group.append("text").attr("class", "row-label").attr("x", 26).attr("y", y + 18).text(judge.short);
      group.append("text").attr("class", "row-value").attr("x", 26).attr("y", y + 36).text(`${score(row.all)} right`);
      if (row.plain) group.append("text").attr("class", "row-note").attr("x", 26).attr("y", y + 52).text(`without in-prompt ${score(row.plain)}`);
      const bars = group.append("g").attr("class", grow ? "grow" : null);
      (["newly_wrong", "newly_right"] as const).forEach(side => {
        const sign = side === "newly_wrong" ? -1 : 1;
        let from0 = 0;
        ERRORS.forEach((error, order) => {
          const pairs = row.all[side][error];
          if (pairs.length === 0) return;
          const [a, b] = [zero + sign * x(from0), zero + sign * x(from0 + pairs.length)];
          from0 += pairs.length;
          const label = `${judge.name}: ${pairs.length} ${side === "newly_wrong" ? "new" : "fixed"} ${WORDS[error]}`;
          const mark = bars.append("g").attr("class", `mark change o-${error}${side === "newly_right" ? " fixed" : ""}`)
            .attr("data-row", at).attr("data-x", sign * (order + 1)).attr("data-key", `change:${judge.key}:${side}:${error}`)
            .attr("role", "button").attr("aria-label", label)
            .on("click", () => view.set({ judge: judge.key, claim: null }));
          mark.append("rect").attr("x", Math.min(a, b)).attr("y", y + 8).attr("width", Math.max(2, Math.abs(b - a) - 1)).attr("height", 20).attr("rx", 4);
          if (Math.abs(b - a) >= 24) {
            mark.append("text").attr("class", "seg-label").attr("x", (a + b) / 2).attr("y", y + 22.5).attr("text-anchor", "middle").text(pairs.length);
          }
          tip.hint(mark.node()!, () => [el("strong", {}, label), el("span", { class: "note" }, "Enter or click lists the flipped pairs.")]);
        });
        root.append("text").attr("class", "row-value").attr("x", zero + sign * (x(from0) + 8)).attr("y", y + 23)
          .attr("text-anchor", sign < 0 ? "end" : "start").text(from0);
      });
    });
    redraw(chart, ...holder.childNodes);
    refresh();
    drawList(rows, from, to);
  };
}
