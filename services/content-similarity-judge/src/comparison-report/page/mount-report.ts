/** How do the report's tabs, keys, side sheet and address work together over one page of data? */
import type { ReportPage } from "../declare-report-page";
import { deriveFacts } from "../derive-report-facts";
import { utcTime } from "../format-values";
import { el, redraw } from "./build-elements";
import type { ReportContext, View } from "./declare-report-context";
import { createAbout } from "./draw-about";
import { createLineView } from "./draw-line-view";
import { createPairSheet } from "./draw-pair-sheet";
import { createPromptView } from "./draw-prompt-view";
import { createReasonView } from "./draw-reason-view";
import { createRuleView } from "./draw-rule-view";
import { createSpeedView } from "./draw-speed-view";
import { foldMark, hatchDefs, lockIcon } from "./draw-symbols";
import { createVerdictView } from "./draw-verdict-view";
import { createRulingStore } from "./keep-rulings";
import { createViewStore, TABS, type Tab } from "./keep-view-state";
import { installTooltip } from "./show-tooltip";
import { createThemeSwitch } from "./switch-theme";

const TITLES: Record<Tab, string> = {
  verdict: "Verdict", prompts: "Prompts", reasons: "Reasons", speed: "Speed", line: "Fold line", rules: "Rule pairs",
};
const CREATE: Record<Tab, (ctx: ReportContext, panel: HTMLElement) => View> = {
  verdict: createVerdictView, prompts: createPromptView, reasons: createReasonView, speed: createSpeedView,
  line: createLineView, rules: createRuleView,
};
type Keyed = View & { key?: (key: string) => boolean };

export function mountReport(root: HTMLElement, page: ReportPage, storage: Storage | null) {
  const view = createViewStore();
  const rulings = createRulingStore(page.rulings, page.rulings_version, storage);
  let facts = deriveFacts(page, rulings.all());
  const drawn = new Set<string>();
  const caseOf = (pair: string | null) => pair === null ? -1 : page.cases.findIndex(one => one.id.startsWith(pair));
  const ctx: ReportContext = {
    page, view, rulings, tip: installTooltip(), facts: () => facts,
    openPair: (at, list) => {
      sheet.step(list ?? [at]);
      view.set({ pair: page.cases[at]!.id.slice(0, 16) });
    },
    firstDraw: chart => !drawn.has(chart) && Boolean(drawn.add(chart)),
    widthOf: container => {
      const style = window.getComputedStyle(container);
      const inner = container.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      return inner > 0 ? Math.floor(inner) : 1120;
    },
  };

  const runs = [...new Set(page.about.runs.map(run => run.run_id))].join(", ");
  const masthead = el("header", { class: "masthead" },
    el("div", { class: "brand" }, foldMark(), el("div", {}, el("h1", {}, "Judge comparison"),
      el("p", {}, `Runs ${runs}, rendered ${utcTime(page.rendered_at)}`))),
    el("div", { class: "masthead-side" }, el("span", { class: "chip private" }, lockIcon(12), "Private"), createThemeSwitch(storage)));
  const tabs = TABS.map((tab, at) => el("button", {
    type: "button", role: "tab", id: `tab-${tab}`, "aria-controls": `panel-${tab}`, "data-tab": tab,
    on: { click: () => view.set({ tab, pair: null }) },
  }, el("kbd", {}, at + 1), el("span", {}, TITLES[tab])));
  const panels = TABS.map(tab => el("section", { role: "tabpanel", id: `panel-${tab}`, "aria-labelledby": `tab-${tab}`, tabindex: "0" }));
  const footer = el("footer");
  root.replaceChildren(hatchDefs(), masthead, el("nav", { class: "tabs", role: "tablist", "aria-label": "Report sections" }, ...tabs),
    el("main", {}, ...panels), footer);
  const sheet = createPairSheet(ctx);
  const about = createAbout(ctx, footer);
  const views = new Map<Tab, Keyed | null>();

  /** One panel failing leaves the others working. */
  function drawPanel(tab: Tab) {
    const panel = panels[TABS.indexOf(tab)]!;
    try {
      if (!views.has(tab)) views.set(tab, CREATE[tab](ctx, panel));
      views.get(tab)?.();
    } catch (error) {
      views.set(tab, null);
      redraw(panel, el("section", { class: "card error", role: "alert" }, el("h2", {}, `The ${TITLES[tab]} tab could not be drawn`),
        el("p", {}, error instanceof Error ? error.message : "Unknown error"),
        el("p", { class: "note" }, "The other tabs still work.")));
    }
  }

  function render(panel = true) {
    const { tab, pair } = view.get();
    tabs.forEach((button, at) => {
      const chosen = TABS[at] === tab;
      button.setAttribute("aria-selected", String(chosen));
      button.setAttribute("tabindex", chosen ? "0" : "-1");
      panels[at]!.hidden = !chosen;
    });
    const open = page.queue.filter(index => facts.truth[index] === null).length;
    const label = tabs[TABS.indexOf("rules")]!.querySelector("span")!;
    label.textContent = open > 0 ? `${TITLES.rules} (${open} to rule)` : TITLES.rules;
    if (panel) drawPanel(tab);
    const at = tab === "rules" ? -1 : caseOf(pair);
    sheet.sync(at >= 0 ? at : null);
    about();
  }

  view.subscribe(changed => {
    if (changed.has("tab")) window.scrollTo?.(0, 0);
    ctx.tip.hide();
    // Opening, stepping or closing the sheet leaves the chart behind it as it is.
    render(!(changed.size === 1 && changed.has("pair") && view.get().tab !== "rules"));
  });
  rulings.subscribe(() => {
    facts = deriveFacts(page, rulings.all());
    render();
  });

  document.addEventListener("keydown", event => {
    if (sheet.open || event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target as Element;
    if (target.closest?.("input, select, textarea")) return;
    const number = Number(event.key);
    if (Number.isInteger(number) && number >= 1 && number <= TABS.length) {
      event.preventDefault();
      view.set({ tab: TABS[number - 1]!, pair: null });
      return;
    }
    const tab = target.closest?.("[role=tab]");
    if (tab) {
      const at = TABS.indexOf(tab.getAttribute("data-tab") as Tab);
      const next = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: TABS.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      view.set({ tab: TABS[(next + TABS.length) % TABS.length]!, pair: null });
      tabs[(next + TABS.length) % TABS.length]!.focus();
      return;
    }
    const rule = views.get("rules");
    if (view.get().tab !== "rules" || !rule?.key) return;
    // A held key must not rule or step through several pairs, nor keep pressing a focused button.
    if (event.repeat) {
      if (/^([sdkn]|enter| |arrowleft|arrowright)$/iu.test(event.key)) event.preventDefault();
      return;
    }
    if (rule.key(event.key)) event.preventDefault();
  });

  let width = 0;
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(entries => {
      const next = Math.floor(entries[0]!.contentRect.width);
      if (next === width) return;
      const first = width === 0;
      width = next;
      if (!first) window.requestAnimationFrame(() => drawPanel(view.get().tab));
    }).observe(root);
  }
  render();
}
