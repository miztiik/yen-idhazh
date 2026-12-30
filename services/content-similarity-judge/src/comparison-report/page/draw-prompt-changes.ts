/** Which answers did the newer prompt fix and which did it break, judge by judge? */
import { max } from "d3-array";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import { signed } from "../format-values";
import { gradeVerdict } from "../grade-reading";
import { comparePrompts, type PromptChange } from "../score-judges";
import { el, redraw } from "./build-elements";
import { chosenClaim, citeClass, citedChanges, citedJudges, type ChangeError, type ChangeSide } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { answerBadge, caseTitles, emptyState, inPromptChip } from "./draw-reading-parts";
import { glyphKey, judgePath, outcomeGlyphPath, verdictIcon } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

const ERRORS = ["missed_repeat", "wrong_merge"] as const;
const WORDS = { missed_repeat: "missed repeats", wrong_merge: "wrong merges" };
const SIDES = [["newly_wrong", -1, "o-broken", "broken"], ["newly_right", 1, "o-fixed", "fixed"]] as const;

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
type Rows = ReturnType<typeof changes>["rows"];

/** The side and error bar of one judge's row that holds a pair, when it flipped. */
function holds(rows: Rows, judge: number, at: number): `${ChangeSide}:${ChangeError}` | null {
  const row = rows.find(one => one.judge === judge);
  for (const [side] of SIDES) {
    const error = row && ERRORS.find(one => row.all[side][one].includes(at));
    if (error) return `${side}:${error}`;
  }
  return null;
}

const moved = (change: PromptChange, side: ChangeSide) => ERRORS.reduce((sum, error) => sum + change[side][error].length, 0);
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
  const list = el("div", { class: "scroll-x flip-list" });
  const legend = el("div", { class: "legend" },
    el("span", { class: "chip" }, el("span", { class: "swatch o-fixed" }), "fixed"),
    el("span", { class: "chip" }, el("span", { class: "swatch o-broken" }), "broken"),
    el("span", { class: "chip" }, glyphKey("missed_repeat"), "missed repeat"),
    el("span", { class: "chip" }, glyphKey("wrong_merge"), "wrong merge"));
  const noise = el("p", { class: "note" });
  const section = el("section", { class: "card", "data-evidence": true },
    el("h2", {}, "What the new prompt changed"), noise, chart, legend, list);
  container.append(section);
  const refresh = roveMarks(chart);

  /** The pairs a claim cites, or else every answer one judge changed between right and wrong. */
  function drawList(rows: Rows, from: number, to: number) {
    const { page, view } = ctx;
    const facts = ctx.facts();
    const claim = chosenClaim(ctx);
    const cited = claim?.tab === "prompts" ? claim.cases : [];
    const wanted = view.get().judge ?? page.judges[claim ? citedJudges(claim)[0] ?? -1 : -1]?.key;
    const chosen = rows.find(row => page.judges[row.judge]!.key === wanted) ?? rows[0]!;
    const flipped = ERRORS.flatMap(error => [...chosen.all.newly_wrong[error], ...chosen.all.newly_right[error]]);
    const listed = cited.length ? cited : flipped;
    const judge = page.judges[chosen.judge]!;
    const title = cited.length ? `${judge.name} on the ${cited.length === 1 ? "pair" : `${cited.length} pairs`} this claim cites`
      : `${judge.name}: ${flipped.length} answers flipped`;
    redraw(list, el("h3", {}, title),
      listed.length === 0 ? el("p", { class: "note" }, "No ruled pair changed between right and wrong.") : el("table", {},
        el("thead", {}, el("tr", {}, ...["Pair", "Your ruling", page.arms[from]!.label, page.arms[to]!.label, "Change"]
          .map(column => el("th", { scope: "col" }, column)))),
        el("tbody", {}, ...listed.map(at => {
          const truth = facts.truth[at]!;
          const [before, now] = [facts.reading(from, chosen.judge, at), facts.reading(to, chosen.judge, at)];
          const [was, is] = [before, now].map(reading => gradeVerdict(reading?.verdict ?? null, truth) === "right");
          const change = was === is ? [is ? "chip" : "chip caution", is ? "still right" : "still wrong"]
            : [is ? "chip good" : "chip bad", is ? "fixed" : "broken"];
          return el("tr", { class: cited.length ? "cited" : null },
            el("td", {}, el("button", { type: "button", class: "link", "data-key": `flip:${at}`,
              on: { click: () => ctx.openPair(at, listed) } }, page.cases[at]!.kind === "known" ? page.cases[at]!.id : caseTitles(page, at)[0]),
            inPromptChip(page, at)),
            el("td", {}, el("span", { class: "answer" }, verdictIcon(truth === "same" ? "YES" : "NO"), truth)),
            el("td", {}, answerBadge(before)),
            el("td", {}, answerBadge(now)),
            el("td", {}, el("span", { class: change[0] }, change[1])));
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
    const claim = chosenClaim(ctx);
    const cited = claim?.tab === "prompts" ? citedChanges(claim, (judge, at) => holds(rows, judge, at)) : new Set<string>();
    const width = Math.max(720, ctx.widthOf(section));
    const [labelW, netW, rowH, top] = [280, 96, 66, 30];
    const half = (width - labelW - netW) / 2;
    const zero = labelW + half;
    const most = max(rows, row => Math.max(moved(row.all, "newly_right"), moved(row.all, "newly_wrong"))) || 1;
    const x = scaleLinear([0, most], [0, half - 40]);
    const height = top + rows.length * rowH + 24;
    const grow = ctx.firstDraw("prompt-changes");
    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", "Answers broken to the left, fixed to the right, and the net change. Arrow keys walk the bars.");
    root.append("text").attr("class", "column-title").attr("x", zero - 8).attr("y", 16).attr("text-anchor", "end").text("broken");
    root.append("text").attr("class", "column-title").attr("x", zero + 8).attr("y", 16).text("fixed");
    root.append("text").attr("class", "column-title").attr("x", width - 12).attr("y", 16).attr("text-anchor", "end").text("net right");
    for (const tick of x.ticks(4).filter(tick => Number.isInteger(tick) && tick > 0)) {
      for (const side of [-1, 1]) {
        root.append("line").attr("class", "grid").attr("x1", zero + side * x(tick)).attr("x2", zero + side * x(tick)).attr("y1", top).attr("y2", height - 24);
        root.append("text").attr("class", "axis").attr("x", zero + side * x(tick)).attr("y", height - 8).attr("text-anchor", "middle").text(tick);
      }
    }
    rows.forEach((row, at) => {
      const judge = page.judges[row.judge]!;
      const y = top + at * rowH;
      const group = root.append("g").attr("class", `row j${row.judge % 5}`);
      group.append("rect").attr("class", "row-tint").attr("x", 0).attr("y", y + 2).attr("width", width).attr("height", rowH - 6).attr("rx", 8);
      group.append("path").attr("class", "judge-mark").attr("d", judgePath(row.judge, 6)).attr("transform", `translate(12,${y + 16})`);
      group.append("text").attr("class", "row-label").attr("x", 26).attr("y", y + 20).text(judge.short);
      group.append("text").attr("class", "row-value").attr("x", 26).attr("y", y + 38).text(`${score(row.all)} right`);
      if (row.plain) group.append("text").attr("class", "row-note").attr("x", 26).attr("y", y + 54).text(`without in-prompt ${score(row.plain)}`);
      const bars = group.append("g").attr("class", grow ? "grow" : null);
      for (const [side, sign, tone, verb] of SIDES) {
        let from0 = 0;
        ERRORS.forEach((error, order) => {
          const pairs = row.all[side][error];
          if (pairs.length === 0) return;
          const [a, b] = [zero + sign * x(from0), zero + sign * x(from0 + pairs.length)];
          from0 += pairs.length;
          const label = `${judge.name}: ${pairs.length} ${WORDS[error]} ${verb}`;
          const mark = bars.append("g").attr("class", `mark change ${tone}${citeClass(cited.size > 0, cited.has(`${row.judge}:${side}:${error}`))}`)
            .attr("data-row", at).attr("data-x", sign * (order + 1)).attr("data-key", `change:${judge.key}:${side}:${error}`)
            .attr("role", "button").attr("aria-label", label)
            .on("click", () => view.set({ judge: judge.key, claim: null }));
          const [left, size] = [Math.min(a, b), Math.max(2, Math.abs(b - a) - 2)];
          mark.append("rect").attr("x", left + 1).attr("y", y + 16).attr("width", size).attr("height", 24).attr("rx", 4);
          if (size >= 44) {
            mark.append("path").attr("class", "glyph").attr("d", outcomeGlyphPath(error)).attr("transform", `translate(${left + 14},${y + 28})`);
          }
          if (size >= 22) {
            mark.append("text").attr("class", "seg-label").attr("x", left + size / 2 + (size >= 44 ? 8 : 0)).attr("y", y + 32.5)
              .attr("text-anchor", "middle").text(pairs.length);
          }
          tip.hint(mark.node()!, () => [el("strong", {}, label), el("span", { class: "note" }, "Enter or click lists the flipped pairs.")]);
        });
        root.append("text").attr("class", "row-value").attr("x", zero + sign * (x(from0) + 8)).attr("y", y + 33)
          .attr("text-anchor", sign < 0 ? "end" : "start").text(from0);
      }
      const net = row.all.after - row.all.before;
      group.append("text").attr("class", `net ${net > 0 ? "gain" : net < 0 ? "loss" : ""}`).attr("x", width - 12).attr("y", y + 38)
        .attr("text-anchor", "end").text(signed(net));
    });
    root.append("line").attr("class", "baseline").attr("x1", zero).attr("x2", zero).attr("y1", top - 6).attr("y2", height - 24);
    redraw(chart, ...holder.childNodes);
    refresh();
    drawList(rows, from, to);
  };
}
