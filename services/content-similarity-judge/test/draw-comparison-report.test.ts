/** Does the report page draw hostile text as text, show what is missing, and keep answers sealed until ruled? */
import { afterEach, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { buildReportPage } from "../src/comparison-report/build-report-page";
import { checkAnalysis } from "../src/comparison-report/check-analysis";
import type { ReportPage } from "../src/comparison-report/declare-report-page";
import { mountReport } from "../src/comparison-report/page/mount-report";
import {
  accepted, frozenInput, HOSTILE_REASON, HOSTILE_TITLE, reportSources, rulingsOf, runFolder, sha,
} from "./comparison-report-fixtures";

const GLOBALS = ["window", "document", "Node", "MouseEvent", "KeyboardEvent"] as const;
const saved = GLOBALS.map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
/** A browser window of its own for one page, so nothing outlives a test. */
let window: Window | null = null;
function open(page: ReportPage) {
  const browser = new Window({ url: "https://report.invalid/", width: 1440, height: 900 });
  window = browser;
  for (const name of GLOBALS) {
    Object.defineProperty(globalThis, name, { configurable: true, value: name === "window" ? browser : browser[name] });
  }
  const root = document.createElement("div");
  document.body.append(root);
  mountReport(root, page, browser.localStorage as unknown as Storage);
  return root;
}
afterEach(async () => {
  await window?.happyDOM.close();
  window = null;
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  }
});

const press = (key: string) => document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
const panel = (tab: string) => document.getElementById(`panel-${tab}`)!;

async function halfRun() {
  const input = await frozenInput();
  const run = runFolder(input, () => accepted("NO"), { slices: [0] });
  return buildReportPage(await reportSources([run]), new Date("2026-12-29T08:00:00Z"));
}

async function fullRun(rulings: Record<string, "same" | "different"> = {}) {
  const input = await frozenInput();
  const run = runFolder(input, (judge) => accepted(judge === 0 ? "YES" : "NO", HOSTILE_REASON));
  return buildReportPage(await reportSources([run], rulingsOf(rulings)), new Date("2026-12-29T08:00:00Z"));
}

test("hostile titles, summaries and reasons stay text on every tab and in the side sheet", async () => {
  const page = await fullRun({ [sha("sport")]: "same" });
  const judged = page.cases.filter(one => one.kind === "pair" && one.id !== sha("sport"));
  const root = open({ ...page, rulings: { ...page.rulings, [judged[0]!.id]: "same" } });
  for (const key of ["1", "2", "3", "4", "5", "6"]) press(key);
  (window!).location.hash = `#tab=verdict&pair=${judged[0]!.id.slice(0, 16)}`;
  await window!.happyDOM.waitUntilComplete();
  const sheet = document.querySelector("dialog.sheet")!;
  expect(sheet.textContent).toContain(`${HOSTILE_TITLE}`);
  expect(sheet.textContent).toContain('See <a href="https://evil.test">');
  expect(document.querySelectorAll("img, a, iframe")).toHaveLength(0);
  expect(root.querySelectorAll("script")).toHaveLength(0);
  expect(document.querySelectorAll("[style*=url]")).toHaveLength(0);
});

test("a queued pair's answers stay sealed until it is ruled", async () => {
  open(await fullRun());
  press("6");
  const rules = panel("rules");
  // The heaviest queued pair is the one no judge read, so rule it first.
  press("s");
  expect(rules.querySelector(".reveal")!.textContent).toContain("No judge read this pair");
  press("n");
  expect(rules.querySelector(".sealed")).not.toBeNull();
  expect(rules.querySelector(".reveal")).toBeNull();
  press("d");
  expect(rules.querySelectorAll(".reveal tbody tr").length).toBe(5);
  expect(window!.localStorage.getItem("judge-report.rulings")).toContain("different");
});

test("each missing piece says so: no rulings, half a run, one prompt, no analysis", async () => {
  const page = await halfRun();
  const root = open(page);
  expect(root.textContent).toContain("Rule some pairs first");
  expect(root.textContent).toContain("The analysis is not written yet");
  expect(root.querySelector(".provisional")!.textContent).toContain("readings in");
  expect(root.textContent).toContain("partial:");
  press("2");
  expect(panel("prompts").textContent).toContain("Only one prompt has been run");
});

test("comparing prompts says which judges changed a verdict when the same prompt asked again", async () => {
  const input = await frozenInput();
  const reworded = { ...input, prompt: { ...input.prompt, system: `${input.prompt.system}\nExamples first.` } };
  const same = () => accepted("YES");
  const flipsOnce = (judge: number, caseId: string) => accepted(judge === 0 && caseId === input.cases[0]!.id ? "NO" : "YES");
  const page = await buildReportPage(await reportSources([
    runFolder(input, same, { runId: "1" }), runFolder(input, flipsOnce, { runId: "2" }), runFolder(reworded, same, { runId: "3" }),
  ]), new Date("2026-12-29T08:00:00Z"));
  open(page);
  press("2");
  expect(panel("prompts").textContent).toContain(`${page.judges[0]!.short} 1 of ${input.cases.length})`);
});

test("a claim's evidence lists the answers it is about and opens its pairs", async () => {
  const input = await frozenInput();
  const run = runFolder(input, (judge) => accepted(judge === 0 ? "YES" : "NO", HOSTILE_REASON));
  const read = await buildReportPage(await reportSources([run]), new Date("2026-12-29T08:00:00Z"));
  const apart = read.cases.find((one, at) => one.kind === "pair" && read.readings.some(reading => reading.case === at))!.id;
  const page = await fullRun({ [apart]: "different" });
  const claim = { text: "t", numbers: [] };
  const analysis = { version: "2026-12-30", written_at: "2026-12-30T00:00:00Z", rulings_seen: 1, headline: "h", claims: [
    { ...claim, id: "merge", tab: "reasons", filter: { judge: page.judges[0]!.key, outcome: "wrong_merge" } },
    { ...claim, id: "pair", tab: "prompts", pairs: [apart] },
  ] };
  open({ ...page, analysis: checkAnalysis(JSON.stringify(analysis), "analysis.json", page) });
  press("3");
  panel("reasons").querySelector<HTMLButtonElement>('[data-key="evidence:merge"]')!.click();
  expect(panel("reasons").querySelectorAll("section.quotes .quote")).toHaveLength(1);
  press("2");
  panel("prompts").querySelector<HTMLButtonElement>('[data-key="evidence:pair"]')!.click();
  await window!.happyDOM.waitUntilComplete();
  expect(document.querySelector("dialog.sheet")!.textContent).toContain(HOSTILE_TITLE);
});

test("a rejected analysis shows why in its own panel and leaves the rest working", async () => {
  const page = await fullRun();
  const root = open({ ...page, analysis: checkAnalysis("{}", "analysis.json", page) });
  expect(root.querySelector(".analysis.error")!.textContent).toContain("analysis.json: version");
  expect(root.querySelectorAll(".pair-strip .cell").length).toBeGreaterThan(0);
});
