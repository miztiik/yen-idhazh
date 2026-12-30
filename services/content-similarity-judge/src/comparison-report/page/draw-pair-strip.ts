/** Which pairs did judges get wrong, and what did each judge answer on each pair under each prompt? */
import { select } from "d3-selection";
import { gradeVerdict, OUTCOME_WORDS, verdictWord } from "../grade-reading";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { caseTitles, emptyState, outcomeChip } from "./draw-reading-parts";
import { judgePath, outcomeGlyphPath, verdictIcon } from "./draw-symbols";
import { roveMarks } from "./rove-marks";

const wrong = new Set(["missed_repeat", "wrong_merge"]);

/** Ruled pairs some judge read, those most judges got wrong first, then the known-answer cases. */
function columns(ctx: ReportContext) {
  const { page } = ctx;
  const facts = ctx.facts();
  const misses = (at: number, primary: boolean) => facts.readingsOfCase(at).filter(one =>
    (!primary || one.arm === facts.primaryArm) && wrong.has(gradeVerdict(one.verdict, facts.truth[at]!))).length;
  const read = (at: number) => facts.truth[at] !== null && facts.readingsOfCase(at).some(one => one.state !== "pending");
  const pairs = page.cases.flatMap((one, at) => one.kind === "pair" && read(at) ? [at] : [])
    .sort((a, b) => misses(b, true) - misses(a, true) || misses(b, false) - misses(a, false) || (page.cases[a]!.id < page.cases[b]!.id ? -1 : 1));
  const known = page.cases.flatMap((one, at) => one.kind === "known" ? [at] : []);
  return { pairs, known };
}

function judgeRows(ctx: ReportContext) {
  const { page } = ctx;
  const primary = ctx.facts().primaryArm;
  return [primary, ...[...page.arms.keys()].reverse().filter(arm => arm !== primary)]
    .flatMap(arm => [...page.arms[arm]!.judges].sort((a, b) => a - b).map(judge => ({ arm, judge })));
}

/** Columns a chosen bar segment or claim names; null when nothing filters them. */
function matching(ctx: ReportContext): Set<number> | null {
  const { page } = ctx;
  const facts = ctx.facts();
  const { judge, outcome, claim } = ctx.view.get();
  const chosen = page.judges.findIndex(one => one.key === judge);
  if (chosen >= 0 && outcome !== null) {
    const arm = page.arms[facts.primaryArm]!.judges.includes(chosen) ? facts.primaryArm
      : Math.max(...page.arms.flatMap((one, at) => one.judges.includes(chosen) ? [at] : []));
    return new Set(page.cases.flatMap((_, at) => facts.truth[at] !== null && facts.reading(arm, chosen, at)
      && gradeVerdict(facts.reading(arm, chosen, at)!.verdict, facts.truth[at]!) === outcome ? [at] : []));
  }
  const named = page.analysis.state === "ready" ? page.analysis.claims.find(one => one.id === claim) : undefined;
  return named && named.cases.length > 0 ? new Set(named.cases) : null;
}

export function createPairStrip(ctx: ReportContext, container: HTMLElement, light: (judge: number | null, outcome: string | null) => void) {
  const chart = el("div", { class: "chart pair-strip scroll-x" });
  const count = el("p", { class: "note" });
  container.append(el("h2", {}, "Which pairs went wrong"), count, chart, el("div", { class: "legend" },
    ...(["right", "missed_repeat", "wrong_merge", "unread"] as const).map(outcomeChip),
    el("span", { class: "chip in-prompt" }, "in prompt")));
  const refresh = roveMarks(chart);

  return () => {
    const { page, tip, view } = ctx;
    const facts = ctx.facts();
    const { pairs, known } = columns(ctx);
    const rows = judgeRows(ctx);
    const all = [...pairs, ...known];
    count.textContent = `${pairs.length} ruled pairs, most judges wrong first, then ${known.length} known-answer pairs. `
      + "Each column is a pair; Enter or click opens it.";
    if (all.length === 0) {
      redraw(chart, emptyState("pairs", "No pair is ruled yet, and no known-answer pair was read."));
      return;
    }
    const longest = Math.max(...page.judges.map(judge => judge.short.length))
      + (page.arms.length > 1 ? Math.max(...page.arms.map(arm => arm.label.length)) : 0);
    const [labelW, rowH, top, gap] = [Math.min(330, 36 + 7.2 * longest), 22, 40, 18];
    const cell = Math.max(12, Math.min(26, Math.floor((ctx.widthOf(container) - labelW - gap - 4) / all.length)));
    const width = labelW + gap + cell * all.length + 4;
    const height = top + rowH * (rows.length + 1) + 6;
    const x = (at: number) => labelW + at * cell + (at >= pairs.length ? gap : 0);
    const matched = matching(ctx);
    const chosen = page.judges.findIndex(one => one.key === view.get().judge);

    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", "Answers on each ruled and known pair. Arrow keys walk the cells; Enter opens the pair.");
    root.append("text").attr("class", "column-title").attr("x", labelW).attr("y", 14).text("Ruled pairs");
    root.append("text").attr("class", "column-title").attr("x", x(pairs.length)).attr("y", 14).text("Known");
    all.forEach((at, column) => {
      if (page.cases[at]!.in_prompt === null) return;
      root.append("rect").attr("class", "in-prompt-mark").attr("x", x(column) + 1).attr("y", top - 16)
        .attr("width", cell - 3).attr("height", 12).attr("rx", 3);
    });

    const cellAt = (row: number, column: number, outcome: string, label: string) => {
      const dim = matched !== null && !matched.has(all[column]!);
      return root.append("g").attr("class", `mark cell o-${outcome}${dim ? " dim" : ""}`)
        .attr("data-row", row).attr("data-x", column).attr("data-key", `strip:${row}:${column}`)
        .attr("role", "button").attr("aria-label", label)
        .on("click", () => ctx.openPair(all[column]!, all));
    };
    const titles = (at: number) => caseTitles(page, at).map(title => el("span", { class: "tip-title" }, title));

    root.append("text").attr("class", "row-label").attr("x", 8).attr("y", top + 14).text("Your ruling");
    all.forEach((at, column) => {
      const truth = facts.truth[at]!;
      const known = page.cases[at]!.kind === "known";
      const mark = cellAt(0, column, "ruling", `${caseTitles(page, at)[0]}: ${known ? "known answer" : "you ruled"} ${truth}`);
      mark.append("rect").attr("x", x(column) + 1).attr("y", top).attr("width", cell - 2).attr("height", rowH - 3).attr("rx", 3);
      const icon = verdictIcon(truth === "same" ? "YES" : "NO");
      icon.setAttribute("x", String(x(column) + (cell - Math.min(cell, 18)) / 2));
      icon.setAttribute("y", String(top + 3));
      icon.setAttribute("width", String(Math.min(cell, 18)));
      mark.node()!.append(icon);
      tip.hint(mark.node()!, () => [...titles(at), el("span", {}, `${known ? "Known answer" : "You ruled"}: ${truth}`),
        page.cases[at]!.pair ? el("span", {}, `Publishing score ${page.cases[at]!.pair!.score.toFixed(3)}`) : null,
        page.cases[at]!.in_prompt !== null ? el("span", { class: "chip in-prompt" }, "in prompt") : null]);
    });

    rows.forEach(({ arm, judge }, index) => {
      const row = index + 1;
      const y = top + row * rowH;
      const dimRow = chosen >= 0 && chosen !== judge;
      const label = root.append("g").attr("class", `row-head j${judge % 5}${dimRow ? " dim" : ""}`);
      label.append("path").attr("class", "judge-mark").attr("d", judgePath(judge, 5)).attr("transform", `translate(12,${y + 9})`);
      const name = label.append("text").attr("class", "row-label").attr("x", 24).attr("y", y + 14).text(page.judges[judge]!.short);
      if (page.arms.length > 1) name.append("tspan").attr("class", "row-arm").text(` ${page.arms[arm]!.label}`);
      all.forEach((at, column) => {
        const reading = facts.reading(arm, judge, at);
        if (!reading) return;
        const outcome = gradeVerdict(reading.verdict, facts.truth[at]!);
        const words = `${page.judges[judge]!.short} (${page.arms[arm]!.label}): ${reading.state === "pending" ? "not read" : verdictWord(reading.verdict)}, ${OUTCOME_WORDS[outcome]}`;
        const mark = cellAt(row, column, outcome, `${caseTitles(page, at)[0]}: ${words}`);
        mark.append("rect").attr("x", x(column) + 1).attr("y", y).attr("width", cell - 2).attr("height", rowH - 3).attr("rx", 3);
        if (outcome !== "right") {
          mark.append("path").attr("class", "glyph").attr("d", outcomeGlyphPath(outcome))
            .attr("transform", `translate(${x(column) + cell / 2},${y + 9.5}) scale(${Math.min(1, (cell - 3) / 12)})`);
        }
        tip.hint(mark.node()!, () => [...titles(at), el("span", {}, `${words}`),
          el("span", {}, `${page.cases[at]!.kind === "known" ? "Known answer" : "You ruled"}: ${facts.truth[at]}`),
          reading.reason ? el("span", { class: "tip-reason" }, reading.reason) : null,
          page.cases[at]!.pair ? el("span", { class: "note" }, `Publishing score ${page.cases[at]!.pair!.score.toFixed(3)}`) : null,
          page.cases[at]!.in_prompt !== null ? el("span", { class: "chip in-prompt" }, "in prompt") : null],
          on => light(on ? judge : null, on ? outcome : null));
      });
    });
    redraw(chart, ...holder.childNodes);
    refresh();
  };
}
