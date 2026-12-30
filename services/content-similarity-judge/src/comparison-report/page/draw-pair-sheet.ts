/** What does the side sheet show about one pair: your ruling, every judge's answer, and both stories? */
import { count, seconds, shortCpu, utcTime } from "../format-values";
import { gradeVerdict, verdictWord } from "../grade-reading";
import { el, redraw } from "./build-elements";
import type { ReportContext } from "./declare-report-context";
import { answerBadge, inPromptChip, judgeRow, judgeTag, outcomeChip, reasonNodes, sealedCard } from "./draw-reading-parts";

export function createPairSheet(ctx: ReportContext) {
  const body = el("div", { class: "sheet-body" });
  const position = el("p", { class: "note" });
  const step = (by: number) => {
    if (list.length === 0 || at === null) return;
    const next = list[(list.indexOf(at) + by + list.length) % list.length]!;
    ctx.view.set({ pair: ctx.page.cases[next]!.id.slice(0, 16) });
  };
  const previous = el("button", { type: "button", "aria-label": "Previous pair ( [ )", on: { click: () => step(-1) } }, "[ Previous");
  const next = el("button", { type: "button", "aria-label": "Next pair ( ] )", on: { click: () => step(1) } }, "Next ]");
  const close = el("button", { type: "button", class: "close", "aria-label": "Close (Escape)", on: { click: () => dismiss() } }, "Close");
  const dialog = el("dialog", { class: "sheet", "aria-labelledby": "sheet-title" },
    el("div", { class: "sheet-bar" }, previous, next, position, close), body);
  document.body.append(dialog);
  let at: number | null = null;
  let list: readonly number[] = [];
  let opener: { node: HTMLElement; key: string | null } | null = null;
  const dismiss = () => ctx.view.set({ pair: null });
  dialog.addEventListener("cancel", event => {
    event.preventDefault();
    dismiss();
  });
  dialog.addEventListener("keydown", event => {
    if (event.key === "[" || event.key === "]") {
      event.preventDefault();
      step(event.key === "[" ? -1 : 1);
    }
  });
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dismiss();
  });

  function content(index: number) {
    const { page } = ctx;
    const facts = ctx.facts();
    const one = page.cases[index]!;
    const truth = facts.truth[index]!;
    const pair = one.pair;
    const todayAt = page.line_values.indexOf(page.today);
    const stories = one.sides
      ? el("div", { class: "sheet-stories" }, ...one.sides.map((side, order) => el("section", { class: "story" },
        el("p", { class: "eyebrow" }, `Story ${order + 1}, published ${utcTime(side.published_at)}`),
        el("h3", {}, side.title ?? "Untitled story"), el("p", { class: "summary" }, side.summary))))
      : el("p", { class: "note" }, "This report holds no published text for this pair.");
    const header = el("header", {},
      el("h2", { id: "sheet-title" }, one.kind === "known" ? `Known-answer pair ${one.id}`
        : pair ? `Pair of ${pair.date}, publishing score ${pair.score.toFixed(3)}` : "Pair"), inPromptChip(page, index),
      // The stories sit below the judges, so their headlines name the pair up here.
      one.sides ? el("ol", { class: "sheet-titles" }, ...one.sides.map(side => el("li", {}, side.title ?? "Untitled story"))) : null,
      one.other_text_runs.length ? el("p", { class: "chip caution" }, `Run ${one.other_text_runs.join(", ")} read another published text of this pair.`) : null);
    if (facts.sealed[index]) {
      return [header, sealedCard(el("button", { type: "button", class: "primary", on: { click: () => {
        ctx.view.set({ tab: "rules", pair: one.id.slice(0, 16) });
      } } }, "Rule this pair")), stories];
    }
    const readings = facts.readingsOfCase(index).filter(reading => reading.state !== "pending")
      .sort((a, b) => b.arm - a.arm || a.judge - b.judge);
    const ruling = el("p", { class: "ruled-line" }, one.kind === "known" ? `Known answer: ${truth}.`
      : truth === null ? "You have not ruled this pair." : `You ruled ${truth}.`);
    const factList = pair ? el("dl", { class: "facts" },
      el("dt", {}, "Publishing score"), el("dd", {}, `${pair.score.toFixed(3)}, plain similarity ${pair.cosine.toFixed(3)}`),
      el("dt", {}, "Today's line"), el("dd", {}, pair.together.rules[todayAt] ? "folds these" : "keeps these apart"),
      el("dt", {}, "Nightly judge"), el("dd", {}, [pair.nightly.verdict, pair.nightly.verdict_swapped]
        .map(value => value === "YES" || value === "NO" ? verdictWord(value) : value?.toLowerCase() ?? "none").join(" / ")),
      el("dt", {}, "Stands for"), el("dd", {}, `${count(pair.weight)} pairs`)) : null;
    const table = el("div", { class: "scroll-x" }, el("table", {},
      el("thead", {}, el("tr", {}, ...["Judge", "Answer", "Outcome", "Reason", "Time and CPU", "Tokens"]
        .map(title => el("th", { scope: "col" }, title)))),
      el("tbody", {}, ...readings.flatMap(reading => [el("tr", { class: judgeRow(reading.judge) },
        el("th", { scope: "row" }, judgeTag(page, reading.judge), page.arms.length > 1 ? el("span", { class: "note" }, page.arms[reading.arm]!.label) : null),
        el("td", {}, answerBadge(reading)),
        el("td", {}, outcomeChip(gradeVerdict(reading.verdict, truth))),
        el("td", { class: "reason" }, ...reasonNodes(reading)),
        el("td", { class: "num" }, reading.seconds === null ? "-" : seconds(reading.seconds),
          reading.cpu === null ? null : el("span", { class: "note cpu" }, shortCpu(reading.cpu))),
        el("td", { class: "num" }, `${reading.prompt_tokens ?? "?"} + ${reading.completion_tokens ?? "?"}`)),
      el("tr", { class: `thinking-row ${judgeRow(reading.judge)}` }, el("td", { colspan: 6 }, el("details", {},
        el("summary", {}, "Thinking and answer text"),
        el("pre", {}, reading.thinking || "No thinking text."), el("pre", {}, reading.answer || "No answer text."))))]))));
    return [header, ruling, readings.length ? table : el("p", { class: "note" }, "No judge read this pair."), factList, stories];
  }

  return {
    get open() {
      return dialog.open;
    },
    /** Remembers the list to step through before the view state opens the sheet. */
    step(around: readonly number[]) {
      list = around;
    },
    /** Shows, updates or closes the sheet to match the open pair. */
    sync(index: number | null) {
      if (index === null) {
        if (!dialog.open) return;
        dialog.close();
        at = null;
        // A redraw may have replaced the mark that opened the sheet; its key names the replacement.
        const target = opener?.node.isConnected ? opener.node
          : [...document.querySelectorAll<HTMLElement>("[data-key]")].find(node => node.getAttribute("data-key") === opener?.key);
        target?.focus();
        return;
      }
      if (!list.includes(index)) list = [index];
      const changed = at !== index;
      at = index;
      position.textContent = list.length > 1 ? `${list.indexOf(index) + 1} of ${list.length} in this view` : "";
      previous.disabled = next.disabled = list.length < 2;
      redraw(body, ...content(index));
      if (!dialog.open) {
        const active = document.activeElement as HTMLElement | null;
        opener = active ? { node: active, key: active.getAttribute("data-key") } : null;
        dialog.showModal();
        close.focus();
      }
      if (changed) body.scrollTop = 0;
    },
  };
}
