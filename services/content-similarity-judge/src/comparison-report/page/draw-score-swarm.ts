/** Where do your ruled pairs sit by score, and which side of a fold line does each fall? */
import { drag } from "d3-drag";
import { forceCollide, forceSimulation, forceX, forceY, type SimulationNodeDatum } from "d3-force";
import { scaleLinear } from "d3-scale";
import { select } from "d3-selection";
import type { Truth } from "../declare-report-page";
import { count } from "../format-values";
import { el, redraw } from "./build-elements";
import { chosenClaim, citeClass } from "./cite-claim";
import type { ReportContext } from "./declare-report-context";
import { caseTitles, emptyState, inPromptChip } from "./draw-reading-parts";
import { roveMarks } from "./rove-marks";

type Dot = SimulationNodeDatum & { at: number; truth: Truth; value: number; r: number };
type Arm = "rules" | "one_line";

const AXIS = { rules: "publishing score", one_line: "plain similarity, which one plain line compares" };

/** What folding or not folding a ruled pair does: a wrong fold, a repeat folded, a repeat missed, or rightly apart. */
export const foldOutcome = (truth: Truth, folds: boolean) => folds
  ? truth === "same" ? { kind: "right", words: "repeat folded" } : { kind: "wrong_merge", words: "wrong fold" }
  : truth === "same" ? { kind: "missed_repeat", words: "repeat missed" } : { kind: "apart", words: "rightly apart" };

export function createScoreSwarm(ctx: ReportContext, container: HTMLElement, choose: (value: number) => void) {
  const chart = el("div", { class: "chart swarm" });
  const sides = el("p", { class: "note sides", "aria-live": "polite" });
  container.append(chart, sides, el("div", { class: "legend" },
    ...[["right", "repeat folded"], ["wrong_merge", "wrong fold"], ["missed_repeat", "repeat missed"], ["apart", "rightly apart"]]
      .map(([kind, words]) => el("span", { class: "chip" }, el("span", { class: `swatch round o-${kind}` }), words!)),
    el("span", { class: "chip" }, "filled = ends in one story, sometimes via a third; bigger dot = stands for more pairs")));
  const refresh = roveMarks(chart);
  let built: { key: string; move: (value: number, at: number) => void } | null = null;

  function build(arm: Arm, width: number, ruled: number[]) {
    const { page, tip } = ctx;
    const facts = ctx.facts();
    const heaviest = Math.max(1, ...ruled.map(at => page.cases[at]!.pair!.weight));
    const dots: Dot[] = ruled.map(at => {
      const pair = page.cases[at]!.pair!;
      return { at, truth: facts.truth[at]!, value: arm === "rules" ? pair.score : pair.cosine,
        r: 3.5 + 12 * Math.sqrt(pair.weight / heaviest) };
    });
    const low = Math.floor(Math.min(page.line_values[0]!, ...dots.map(dot => dot.value)) * 50) / 50;
    const [labelW, height, lanes] = [110, 300, { same: 92, different: 212 }];
    const x = scaleLinear([low, 1], [labelW, width - 24]);
    for (const dot of dots) [dot.x, dot.y] = [x(dot.value), lanes[dot.truth]];
    const simulation = forceSimulation(dots).force("x", forceX<Dot>(dot => x(dot.value)).strength(1))
      .force("y", forceY<Dot>(dot => lanes[dot.truth]).strength(0.12)).force("collide", forceCollide<Dot>(dot => dot.r + 0.8))
      .stop();
    for (let i = 0; i < 240; i++) simulation.tick();

    const holder = el("div");
    const root = select(holder).append("svg").attr("width", width).attr("height", height).attr("role", "group")
      .attr("aria-label", `Your ruled pairs by ${AXIS[arm]}. Arrow keys walk the dots; Enter opens one. The line moves with its own arrow keys.`);
    for (const tick of x.ticks(8)) {
      root.append("line").attr("class", "grid").attr("x1", x(tick)).attr("x2", x(tick)).attr("y1", 34).attr("y2", height - 30);
      root.append("text").attr("class", "axis").attr("x", x(tick)).attr("y", height - 14).attr("text-anchor", "middle").text(tick.toFixed(2));
    }
    root.append("text").attr("class", "axis").attr("x", width - 24).attr("y", height - 1).attr("text-anchor", "end").text(AXIS[arm]);
    for (const [truth, y] of Object.entries(lanes)) {
      root.append("text").attr("class", "row-label").attr("x", 8).attr("y", y + 5).text(`You: ${truth}`);
    }
    const today = root.append("g").attr("class", "today");
    today.append("line").attr("class", "reference today").attr("x1", x(page.today)).attr("x2", x(page.today)).attr("y1", 30).attr("y2", height - 30);
    today.append("text").attr("class", "reference-label today").attr("x", x(page.today) - 4).attr("y", height - 34).attr("text-anchor", "end")
      .text(`today ${page.today.toFixed(2)}`);

    const list = [...dots].sort((a, b) => a.value - b.value).map(dot => dot.at);
    const marks = root.append("g").selectAll<SVGCircleElement, Dot>("circle").data(dots).join("circle")
      .attr("class", "mark swarm-dot").attr("cx", dot => dot.x!).attr("cy", dot => dot.y!).attr("r", dot => dot.r)
      .attr("data-row", dot => dot.truth === "same" ? 0 : 1).attr("data-x", dot => dot.x!)
      .attr("data-key", dot => `swarm:${dot.at}`).attr("role", "button")
      .on("click", (_, dot) => ctx.openPair(dot.at, list));
    marks.nodes().forEach((node, index) => {
      const dot = dots[index]!;
      tip.hint(node, () => [el("strong", {}, caseTitles(page, dot.at)[0]), el("span", {}, `You ruled ${dot.truth}`),
        el("span", {}, `${arm === "rules" ? "Publishing score" : "Plain similarity"} ${dot.value.toFixed(3)}`),
        el("span", {}, `Stands for ${count(page.cases[dot.at]!.pair!.weight)} pairs`), inPromptChip(page, dot.at)]);
    });

    const [first, last] = [page.line_values[0]!, page.line_values.at(-1)!];
    const nearest = (value: number) => page.line_values.reduce((best, one) => Math.abs(one - value) < Math.abs(best - value) ? one : best);
    const handle = root.append("g").attr("class", "fold-line").attr("tabindex", 0).attr("role", "slider")
      .attr("data-key", "fold-line").attr("aria-label", "Fold line").attr("aria-valuemin", first).attr("aria-valuemax", last);
    handle.append("rect").attr("class", "hit").attr("x", -9).attr("y", 24).attr("width", 18).attr("height", height - 54);
    handle.append("line").attr("class", "line").attr("x1", 0).attr("x2", 0).attr("y1", 30).attr("y2", height - 30);
    const grip = handle.append("rect").attr("class", "grip").attr("x", -26).attr("y", 6).attr("width", 52).attr("height", 22).attr("rx", 11);
    const label = handle.append("text").attr("class", "grip-label").attr("x", 0).attr("y", 21).attr("text-anchor", "middle");
    handle.call(drag<SVGGElement, unknown>().on("drag", event => choose(nearest(x.invert(event.x)))));
    handle.on("keydown", (event: KeyboardEvent) => {
      const index = page.line_values.indexOf(Number(handle.attr("aria-valuenow")));
      const next = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: page.line_values.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      choose(page.line_values[Math.max(0, Math.min(page.line_values.length - 1, next))]!);
    });
    grip.attr("aria-hidden", "true");
    redraw(chart, ...holder.childNodes);

    const move = (value: number, at: number) => {
      handle.attr("transform", `translate(${x(value)},0)`).attr("aria-valuenow", value);
      label.text(value.toFixed(2));
      const claim = chosenClaim(ctx);
      const cited = new Set(claim?.tab === "line" ? claim.cases : []);
      marks.each(function (dot) {
        const folds = page.cases[dot.at]!.pair!.together[arm][at]!;
        const outcome = foldOutcome(dot.truth, folds);
        select(this).attr("class", `mark swarm-dot o-${outcome.kind}${folds ? " folds" : ""}${citeClass(cited.size > 0, cited.has(dot.at))}`)
          .attr("aria-label", `${caseTitles(page, dot.at)[0]}: you ruled ${dot.truth}, ${outcome.words}`);
      });
      const below = (truth: Truth, side: boolean) => dots.filter(dot => dot.truth === truth && (dot.value < value) === side).length;
      sides.textContent = `Below ${value.toFixed(2)}: ${below("same", true)} same, ${below("different", true)} different. `
        + `At or above: ${below("same", false)} same, ${below("different", false)} different.`;
      refresh();
    };
    return move;
  }

  return (arm: Arm, value: number) => {
    const { page } = ctx;
    const facts = ctx.facts();
    const ruled = page.cases.flatMap((one, at) => one.pair && facts.truth[at] !== null ? [at] : []);
    if (ruled.length === 0) {
      built = null;
      redraw(chart, emptyState("pairs", "No pair is ruled yet. Rule pairs to see them against the line."));
      sides.textContent = "";
      return;
    }
    const width = Math.max(720, ctx.widthOf(container));
    const key = `${arm}:${width}:${ruled.map(at => `${at}${facts.truth[at]}`).join()}`;
    if (built?.key !== key) built = { key, move: build(arm, width, ruled) };
    built.move(value, page.line_values.indexOf(value));
  };
}
