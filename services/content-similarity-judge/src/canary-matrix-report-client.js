/* How does the report page switch tabs, keep answers hidden until a ruling, and export the rulings?
 * The server renders every word; this only shows, hides and records. */
(() => {
  "use strict";
  const CHOICES = ["same", "different", "skip"];
  // RulingsSchema reads this back; render-canary-matrix-report.test.ts holds the two in step.
  const rulingsDocument = (version, rulings) => ({
    version,
    rulings: Object.keys(rulings).filter(key => CHOICES.includes(rulings[key])).sort()
      .map(pair_key => ({ pair_key, ruling: rulings[pair_key] })),
  });
  globalThis.matrixReportClient = { rulingsDocument };
  if (typeof document === "undefined") return;

  const data = JSON.parse(document.getElementById("report-data").textContent);
  const $ = selector => [...document.querySelectorAll(selector)];
  function stored() {
    try {
      return JSON.parse(localStorage.getItem(data.storageKey) ?? "{}");
    } catch {
      return {};
    }
  }
  const rulings = { ...data.rulings, ...stored() };
  const unsaved = () => Object.keys(rulings).filter(key => rulings[key] !== data.rulings[key]).length;
  const revealed = key => rulings[key] === "same" || rulings[key] === "different";
  let storable = true;
  function save() {
    try {
      localStorage.setItem(data.storageKey, JSON.stringify(rulings));
    } catch {
      storable = false;
    }
  }

  const tabs = $('[role="tab"]');
  function showTab(name) {
    const chosen = tabs.some(tab => tab.dataset.tab === name) ? name : "overview";
    for (const tab of tabs) {
      const on = tab.dataset.tab === chosen;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
    }
  }
  function openTab(name) {
    history.replaceState(null, "", `#${name}`);
    showTab(name);
    window.scrollTo(0, 0);
  }
  tabs.forEach((tab, at) => {
    tab.addEventListener("click", () => openTab(tab.dataset.tab));
    tab.addEventListener("keydown", event => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
      if (!step) return;
      const next = tabs[(at + step + tabs.length) % tabs.length];
      openTab(next.dataset.tab);
      next.focus();
      event.preventDefault();
    });
  });
  for (const link of $("[data-tab-link]")) {
    link.addEventListener("click", event => {
      event.preventDefault();
      openTab(link.dataset.tabLink);
    });
  }
  window.addEventListener("hashchange", () => showTab(location.hash.slice(1)));

  const cards = $("[data-card]");
  let at = Math.max(0, cards.findIndex(card => !rulings[card.dataset.card]));
  // The one ruled pair whose ruling may be changed; every other ruled pair ignores new rulings.
  let changing = null;
  const locked = key => revealed(key) && changing !== key;
  const unchosen = () => cards.filter(card => !rulings[card.dataset.card]).length;
  const filters = {
    all: () => true,
    // A hidden pair listed as split would give away that its judges disagree.
    split: row => row.dataset.split === "true" && !row.classList.contains("blind"),
    queued: row => row.dataset.queued === "true",
    known: row => row.dataset.cohort === "known",
  };
  function filterCases() {
    for (const select of $("[data-case-filter]")) {
      for (const row of $("[data-row]")) row.hidden = !filters[select.value](row);
    }
  }
  function draw() {
    for (const element of $("[data-mask]")) element.classList.toggle("blind", !revealed(element.dataset.mask));
    filterCases();
    const ruled = cards.filter(card => revealed(card.dataset.card)).length;
    const skipped = cards.filter(card => rulings[card.dataset.card] === "skip").length;
    for (const node of $("[data-tab-count]")) node.textContent = `${ruled}/${cards.length}`;
    for (const node of $("[data-ruled]")) node.textContent = `${ruled} of ${cards.length} ruled, ${skipped} skipped`;
    for (const node of $("[data-meter]")) node.value = ruled;
    for (const node of $("[data-unsaved]")) {
      const count = unsaved();
      node.hidden = count === 0;
      node.textContent = `${count} ruling${count === 1 ? " is" : "s are"} not in these numbers yet: `
        + "export rulings.json on the Rulings tab, then render again."
        + (storable ? "" : " This browser cannot keep them, so export before closing the page.");
    }
    const open = unchosen();
    cards.forEach((card, index) => {
      card.hidden = index !== at;
      const key = card.dataset.card;
      const value = rulings[key];
      for (const button of card.querySelectorAll("[data-rule]")) {
        button.setAttribute("aria-pressed", String(button.dataset.rule === value));
        button.setAttribute("aria-disabled", String(locked(key)));
      }
      card.querySelector("[data-reveal]").hidden = !revealed(key);
      card.querySelector("[data-status]").textContent = changing === key ? "Choose the new ruling."
        : revealed(key) ? "Ruled." : value === "skip" ? "Skipped. The answers stay hidden." : "";
      card.querySelector("[data-next-open]").hidden = !value || open === 0;
      card.querySelector("[data-all-done]").hidden = open > 0;
      card.querySelector("[data-unlock]").hidden = !locked(key);
    });
  }
  const show = () => cards[at]?.scrollIntoView({ block: "start" });
  const move = step => {
    changing = null;
    at = Math.min(cards.length - 1, Math.max(0, at + step));
    draw();
    show();
  };
  function nextOpen() {
    changing = null;
    const open = [...cards.keys()].map(offset => (at + 1 + offset) % cards.length)
      .find(index => !rulings[cards[index].dataset.card]);
    if (open !== undefined) at = open;
    draw();
    show();
  }
  function rule(value) {
    const card = cards[at];
    if (!card || locked(card.dataset.card)) return;
    rulings[card.dataset.card] = value;
    changing = null;
    save();
    if (value === "skip") return nextOpen();
    draw();
    card.querySelector("[data-reveal]").scrollIntoView({ block: "nearest" });
  }
  function unlock() {
    changing = cards[at].dataset.card;
    draw();
    cards[at].querySelector('[data-rule][aria-pressed="true"]')?.focus();
  }
  for (const button of $("[data-rule]")) button.addEventListener("click", () => rule(button.dataset.rule));
  for (const button of $("[data-step]")) button.addEventListener("click", () => move(Number(button.dataset.step)));
  for (const button of $("[data-next-open]")) button.addEventListener("click", nextOpen);
  for (const button of $("[data-unlock]")) button.addEventListener("click", unlock);
  const keys = {
    s: () => rule("same"), d: () => rule("different"), k: () => rule("skip"), n: nextOpen,
    arrowright: () => move(1), arrowleft: () => move(-1),
  };
  document.addEventListener("keydown", event => {
    if (document.getElementById("panel-rulings").hidden || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target.closest("input, select, textarea")) return;
    const key = event.key.toLowerCase();
    // A held key must not rule or step through several pairs, nor keep pressing a focused button.
    if (event.repeat) {
      if (Object.hasOwn(keys, key) || key === "enter" || key === " ") event.preventDefault();
      return;
    }
    if (!Object.hasOwn(keys, key) || (key.startsWith("arrow") && event.target.closest("[role=tab]"))) return;
    event.preventDefault();
    keys[key]();
  });

  for (const button of $("[data-export]")) {
    button.addEventListener("click", () => {
      const text = `${JSON.stringify(rulingsDocument(data.rulingsVersion, rulings), null, 2)}\n`;
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
      link.download = "rulings.json";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
  }

  for (const select of $("[data-case-filter]")) select.addEventListener("change", filterCases);

  showTab(location.hash.slice(1));
  draw();
})();
