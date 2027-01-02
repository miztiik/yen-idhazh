/** The fold line tab: your rulings against a movable line, the estimates at each value and what would change. */
import { foldFigures } from "../derive-report-facts";
import type { LineFigure } from "../estimate-fold-lines";
import { count, signed, span } from "../format-values";
import { el, redraw, segmented } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { tabClaims } from "./draw-claims";
import { createLineBands } from "./draw-line-bands";
import { caseTitles, inPromptChip } from "./draw-reading-parts";
import { createScoreSwarm, foldOutcome } from "./draw-score-swarm";

const ARM_WORDS = { rules: "today's rules", one_line: "one plain line" };

function readout(figure: LineFigure, today: LineFigure) {
  const column = (title: string, one: LineFigure) => el("div", { class: "readout-column" },
    el("h3", {}, title),
    el("dl", {},
      el("dt", {}, "Wrong folds"), el("dd", {}, `${span(one.wrong)} pairs`),
      el("dt", {}, "Repeats folded"), el("dd", {}, `${span(one.repeats)} pairs`),
      el("dt", {}, "Stories folded"), el("dd", {}, `${count(one.stories)}`)));
  return el("div", { class: "readout", "aria-live": "polite" },
    column(`At ${figure.value.toFixed(2)}, ${ARM_WORDS[figure.arm]}`, figure), column(`Today: ${today.value.toFixed(2)}, today's rules`, today),
    el("p", { class: "note" }, `Against today: ${signed(figure.against_today.stories)} stories folded. Pair counts are estimates from the sample; a range counts unknown pairs both ways.`));
}

export function createLineView(ctx: ReportContext, panel: HTMLElement): View {
  const { page, view } = ctx;
  const claims = el("div");
  const controls = el("div", { class: "toolbar" });
  const figuresSlot = el("div");
  const changed = el("div");
  const table = el("div", { class: "scroll-x" });
  const swarmCard = el("section", { class: "card", "data-evidence": true }, el("h2", {}, "Your rulings against the line"));
  const bandCard = el("section", { class: "card" }, el("h2", {}, "What each line value would fold"), figuresSlot);
  panel.append(claims, controls, swarmCard, bandCard, el("section", { class: "card" }, changed),
    el("details", { class: "card table-card" }, el("summary", {}, "Every value"), table));
  const choose = (value: number) => view.set({ line: value, claim: null });
  const swarm = createScoreSwarm(ctx, swarmCard, choose);
  const bands = createLineBands(ctx, bandCard, choose);

  return () => {
    const { by, line } = view.get();
    const value = line !== null && page.line_values.includes(line) ? line : page.today;
    const at = page.line_values.indexOf(value);
    const todayAt = page.line_values.indexOf(page.today);
    const figures = foldFigures(page, ctx.facts());
    const find = (arm: string, one: number) => figures.find(figure => figure.arm === arm && figure.value === one)!;
    redraw(claims, tabClaims(ctx, "line"));
    redraw(controls, segmented("Rule", [["rules", "Today's rules"], ["one_line", "One plain line"]], by, chosen => view.set({ by: chosen })));
    swarm(by, value);
    redraw(figuresSlot, readout(find(by, value), find("rules", page.today)));
    bands(by, value);

    const facts = ctx.facts();
    const moved = page.cases.flatMap((one, index) => one.pair && facts.truth[index] !== null
      && one.pair.together[by][at] !== one.pair.together.rules[todayAt] ? [index] : []);
    redraw(changed, el("h2", {}, `Ruled pairs that change: ${moved.length}`),
      moved.length === 0 ? el("p", { class: "note" }, `Every ruled pair folds at ${value.toFixed(2)} as it does today.`)
        : el("ul", { class: "changed-list" }, ...moved.map(index => {
          const folds = page.cases[index]!.pair!.together[by][at]!;
          const outcome = foldOutcome(facts.truth[index]!, folds);
          return el("li", {},
            el("span", { class: `chip outcome o-${outcome.kind}` }, folds ? "would fold" : "would split"),
            el("button", { type: "button", class: "link", "data-key": `moved:${index}`, on: { click: () => ctx.openPair(index, moved) } },
              caseTitles(page, index)[0]),
            el("span", { class: "note" }, `you ruled ${facts.truth[index]}: ${outcome.words}`), inPromptChip(page, index));
        })));
    redraw(table, el("table", {},
      el("thead", {}, el("tr", {}, ...["Rule", "Line", "Stories folded", "Pairs folded", "Wrong folds", "Repeats folded", "Stories vs today"]
        .map(title => el("th", { scope: "col" }, title)))),
      el("tbody", {}, ...figures.map(one => el("tr", { class: one.arm === "rules" && one.value === page.today ? "today" : "" },
        el("td", {}, ARM_WORDS[one.arm]), el("th", { scope: "row" }, one.value.toFixed(2)), el("td", { class: "num" }, count(one.stories)),
        el("td", { class: "num" }, `${count(one.folded)} (${one.checked} read)`), el("td", { class: "num" }, span(one.wrong)),
        el("td", { class: "num" }, span(one.repeats)), el("td", { class: "num" }, signed(one.against_today.stories)))))));
  };
}
