/** The rule tab: read a queued pair blind, rule it, then see what every judge answered. */
import { linePairs } from "../derive-report-facts";
import { narrowByRuling } from "../estimate-fold-lines";
import { count, decimal, utcTime } from "../format-values";
import { gradeVerdict, verdictWord } from "../grade-reading";
import type { Ruling } from "../../declare-canary-report";
import { el, redraw } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { answerBadge, emptyState, inPromptChip, judgeRow, judgeTag, outcomeChip, reasonNodes, sealedCard } from "./draw-reading-parts";
import { roveMarks } from "./rove-marks";

/** The judged definition of same and different, as the compared prompt states it. */
function definition(ctx: ReportContext) {
  const lines = ctx.page.arms[ctx.facts().primaryArm]!.system.split("\n").map(line => line.replace(/^- /u, ""));
  const found = ["YES: ", "NO: "].map(start => lines.find(line => line.startsWith(start)));
  return found[0] && found[1] ? el("details", { class: "definition" }, el("summary", {}, "What counts as the same event"),
    el("p", {}, el("strong", {}, "Same. "), found[0].slice(5)), el("p", {}, el("strong", {}, "Different. "), found[1].slice(4))) : null;
}

export function createRuleView(ctx: ReportContext, panel: HTMLElement): View & { key: (key: string) => boolean } {
  const bar = el("div", { class: "rule-bar" });
  const dots = el("div", { class: "dots", role: "group", "aria-label": "Queued pairs" });
  const card = el("article", { class: "card rule-card" });
  const pager = el("div", { class: "pager" });
  panel.append(bar, dots, card, pager);
  const refreshDots = roveMarks(dots);
  const queue = ctx.page.queue;
  const firstOpen = () => Math.max(0, queue.findIndex(at => !ctx.rulings.all()[ctx.page.cases[at]!.id]));
  let position = firstOpen();
  let changing: number | null = null;
  /** The pair just ruled, whose answers fade in once. */
  let fresh: number | null = null;

  const rulingOf = (at: number): Ruling | undefined => ctx.rulings.all()[ctx.page.cases[at]!.id];
  const locked = (at: number) => ctx.facts().truth[at] !== null && changing !== at;

  function go(next: number, scroll = true) {
    changing = null;
    position = Math.min(queue.length - 1, Math.max(0, next));
    ctx.view.set({ pair: ctx.page.cases[queue[position]!]!.id.slice(0, 16) });
    draw();
    if (scroll) card.scrollIntoView?.({ block: "nearest" });
  }
  function nextOpen() {
    const open = queue.map((_, offset) => (position + 1 + offset) % queue.length).find(index => !rulingOf(queue[index]!));
    if (open !== undefined) go(open);
  }
  function rule(value: Ruling) {
    const at = queue[position]!;
    if (locked(at)) return;
    changing = null;
    fresh = value === "skip" ? null : at;
    ctx.rulings.set(ctx.page.cases[at]!.id, value);
    if (value === "skip") nextOpen();
    else card.querySelector(".reveal")?.scrollIntoView?.({ block: "nearest" });
  }

  function revealed(at: number) {
    const { page } = ctx;
    const facts = ctx.facts();
    const one = page.cases[at]!;
    const truth = facts.truth[at]!;
    const readings = facts.readingsOfCase(at).filter(reading => reading.state !== "pending")
      .sort((a, b) => b.arm - a.arm || a.judge - b.judge);
    const pair = one.pair!;
    const folds = pair.together.rules[page.line_values.indexOf(page.today)];
    return el("div", { class: fresh === at ? "reveal fresh" : "reveal" },
      el("h3", {}, "What the judges answered"),
      readings.length === 0 ? el("p", { class: "note" }, "No judge read this pair.") : el("div", { class: "scroll-x" }, el("table", {},
        el("thead", {}, el("tr", {}, ...["Judge", "Prompt", "Answer", "Against your ruling", "Reason", "Seconds"]
          .map(title => el("th", { scope: "col" }, title)))),
        el("tbody", {}, ...readings.map(reading => el("tr", { class: judgeRow(reading.judge) },
          el("th", { scope: "row" }, judgeTag(page, reading.judge)),
          el("td", {}, page.arms[reading.arm]!.label),
          el("td", {}, answerBadge(reading)),
          el("td", {}, outcomeChip(gradeVerdict(reading.verdict, truth))),
          el("td", { class: "reason" }, ...reasonNodes(reading)),
          el("td", { class: "num" }, reading.seconds === null ? "-" : count(reading.seconds))))))),
      el("dl", { class: "facts" },
        el("dt", {}, "Nightly judge, both orders"),
        el("dd", {}, `${word(pair.nightly.verdict)} / ${word(pair.nightly.verdict_swapped)}`),
        el("dt", {}, "Today's line"), el("dd", {}, folds ? "folds these into one story" : "keeps these apart"),
        el("dt", {}, "Publishing score"), el("dd", {}, `${pair.score.toFixed(3)}, plain similarity ${pair.cosine.toFixed(3)}, judged ${pair.date}`),
        el("dt", {}, "Stands for"), el("dd", {}, `${count(pair.weight)} pairs`)));
  }
  const word = (verdict: string | null) => verdict === "YES" || verdict === "NO" ? verdictWord(verdict) : verdict?.toLowerCase() ?? "none";

  function draw() {
    const { page } = ctx;
    const facts = ctx.facts();
    if (queue.length === 0) {
      redraw(bar);
      redraw(dots);
      redraw(card, emptyState("pairs", "Nothing to rule: every judge called every pair that folds at a replayed value the same."));
      redraw(pager);
      return;
    }
    const target = ctx.view.get().pair;
    const wanted = target === null ? -1 : queue.findIndex(at => page.cases[at]!.id.startsWith(target));
    if (wanted >= 0) position = wanted;
    const at = queue[position]!;
    const one = page.cases[at]!;
    const ruling = rulingOf(at);
    const ruled = queue.filter(index => facts.truth[index] !== null).length;
    const skipped = queue.filter(index => rulingOf(index) === "skip").length;
    const unexported = ctx.rulings.unexported();
    const button = (value: Ruling, label: string, key: string) => el("button", {
      type: "button", class: `rule-button ${value}`, "aria-pressed": String(ruling === value),
      "aria-disabled": String(locked(at)), "data-key": `rule:${value}`, on: { click: () => rule(value) },
    }, label, el("kbd", {}, key));
    redraw(bar,
      button("same", "Same event", "S"), button("different", "Different", "D"), button("skip", "Skip", "K"),
      el("button", { type: "button", "data-key": "next-open", on: { click: nextOpen } }, "Next unruled", el("kbd", {}, "N")),
      el("p", { class: "rule-status", role: "status" }, `${ruled} of ${queue.length} ruled, ${skipped} skipped`),
      el("button", { type: "button", class: "primary export", "data-key": "export", on: { click: () => ctx.rulings.download() } },
        "Export rulings.json", unexported > 0 ? el("span", { class: "count" }, `${unexported} new`) : null),
      ctx.rulings.storable ? null : el("p", { class: "chip caution" }, "This browser cannot keep rulings: export before closing."));
    redraw(dots, ...queue.map((index, order) => {
      const own = rulingOf(index);
      return el("button", {
        type: "button", class: `mark dot-button ${own ?? "open"}${order === position ? " current" : ""}`, "data-row": 0,
        "data-x": order, "data-key": `dot:${index}`,
        "aria-label": `Pair ${order + 1}: ${own ?? "not ruled"}`, "aria-current": order === position ? "true" : null,
        on: { click: () => go(order, false) },
      });
    }));
    refreshDots();
    const narrows = narrowByRuling(linePairs(page, facts), page.line_values.indexOf(page.today), queue.map(index => page.cases[index]!.id));
    redraw(card,
      el("header", { class: "rule-head" }, el("h2", {}, `Pair ${position + 1} of ${queue.length}`), inPromptChip(page, at),
        el("p", { class: "note" }, `Ruling every queued pair up to this one narrows today's wrong-fold share to a range of ${decimal(narrows[position]!)} points.`),
        definition(ctx)),
      el("div", { class: "stories" }, ...(one.sides ?? []).map((side, index) => el("section", { class: "story", tabindex: "0", "aria-label": `Story ${index + 1}` },
        el("p", { class: "eyebrow" }, `Story ${index + 1}, published ${utcTime(side.published_at)}`),
        el("h3", {}, side.title ?? "Untitled story"), el("p", { class: "summary" }, side.summary)))),
      facts.truth[at] !== null
        ? el("div", {}, el("p", { class: "ruled-line" }, `You ruled ${facts.truth[at]}.`,
          changing === at ? el("span", { class: "note" }, " Choose the new ruling.")
            : el("button", { type: "button", class: "link", "data-key": "change", on: { click: () => {
              changing = at;
              draw();
              (bar.querySelector('[aria-pressed="true"]') as HTMLElement | null)?.focus();
            } } }, "Change ruling")), revealed(at))
        : sealedCard(ruling === "skip" ? el("p", { class: "note" }, "Skipped. The answers stay hidden.") : null));
    redraw(pager,
      el("button", { type: "button", "data-key": "previous", on: { click: () => go(position - 1) } }, "Previous"),
      el("button", { type: "button", "data-key": "next", on: { click: () => go(position + 1) } }, "Next"));
    fresh = null;
  }

  const keys: Record<string, () => void> = {
    s: () => rule("same"), d: () => rule("different"), k: () => rule("skip"), n: nextOpen,
    arrowright: () => go(position + 1), arrowleft: () => go(position - 1),
  };
  return Object.assign(draw, {
    key(pressed: string) {
      const action = keys[pressed.toLowerCase()];
      if (!action || queue.length === 0) return false;
      action();
      return true;
    },
  });
}
