/** Does the comparison report weigh, score, queue and check what it declares, and keep hostile text inert? */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { buildReportPage, readPageReading } from "../src/comparison-report/build-report-page";
import { checkAnalysis } from "../src/comparison-report/check-analysis";
import { ANALYSIS_VERSION } from "../src/comparison-report/declare-analysis";
import type { PageCase, PageReading, ReportPage, Verdict } from "../src/comparison-report/declare-report-page";
import { deriveFacts, foldFigures, linePairs } from "../src/comparison-report/derive-report-facts";
import { narrowByRuling } from "../src/comparison-report/estimate-fold-lines";
import { listReasonChanges } from "../src/comparison-report/mark-reason-characters";
import { rulingsDocument } from "../src/comparison-report/page/keep-rulings";
import { queueRulings, type QueueCandidate } from "../src/comparison-report/queue-rulings";
import { bundlePageAssets, renderReportHtml } from "../src/comparison-report/render-report-page";
import type { LineTruth } from "../src/comparison-report/resolve-pair-truth";
import { breakEven, pickJudge } from "../src/comparison-report/score-judges";
import { RULINGS_VERSION, RulingsSchema } from "../src/declare-canary-report";
import {
  accepted, chanceOf, frozenInput, HOSTILE_REASON, HOSTILE_SUMMARY, HOSTILE_TITLE, refused, reportSources, rulingsOf,
  runFolder, sha,
} from "./comparison-report-fixtures";

const at = new Date("2026-12-29T08:00:00Z");

/** Two judged pairs: every judge calls "apart" different; they split on "split"; judge 1's "apart" reason is refused. */
async function twoPairRun() {
  const input = await frozenInput();
  const [apart, split] = input.cases.filter(one => one.cohort === "near_line").map(one => one.id) as [string, string];
  const run = runFolder(input, (judge, id) => id === apart
    ? judge === 1 ? refused("NO", "</td><script>alert(3)</script> caf\u00e9") : accepted("NO")
    : id === split ? accepted(judge === 0 ? "YES" : "NO", HOSTILE_REASON) : accepted("NO"));
  return { input, run, apart, split };
}

test("each judged pair stands for its pick and sampling weight, and unknown pairs widen the range", async () => {
  const { run, apart, split } = await twoPairRun();
  const page = await buildReportPage(await reportSources([run]), at);
  const weightOf = (id: string) => 1.5 / chanceOf(id);
  expect(page.near_line).toMatchObject({ eligible: 3, picked: 2 });
  const pairs = new Map(linePairs(page, deriveFacts(page, {})).map(pair => [pair.key, pair]));
  expect(pairs.get(apart)).toMatchObject({ truth: "different", weight: weightOf(apart) });
  expect(pairs.get(split)).toMatchObject({ truth: "unknown", weight: weightOf(split) });
  expect(pairs.get(sha("sport"))).toMatchObject({ truth: "same", weight: 10 });
  const today = (rulings: Record<string, "same" | "different">) =>
    foldFigures(page, deriveFacts(page, rulings)).find(figure => figure.arm === "rules" && figure.value === 0.85)!;
  const total = weightOf(apart) + weightOf(split) + 10;
  expect(today({})).toMatchObject({
    stories: 3, folded: total,
    wrong: { low: weightOf(apart), high: weightOf(apart) + weightOf(split) }, repeats: { low: 10, high: 10 + weightOf(split) },
  });
  expect(today({ [split]: "same" })).toMatchObject({
    wrong: { low: weightOf(apart), high: weightOf(apart) }, repeats: { low: 10 + weightOf(split), high: 10 + weightOf(split) },
  });
});

test("a refused reason still counts, unread folding pairs are queued with their text, and a ruling unseals", async () => {
  const { run, apart, split } = await twoPairRun();
  const page = await buildReportPage(await reportSources([run], rulingsOf({ [apart]: "different" })), at);
  const reading = page.readings.find(one => page.cases[one.case]!.id === apart && one.judge === 1)!;
  expect(reading).toMatchObject({ state: "refused", verdict: "NO", changes: ["accent"] });
  expect(page.queue.map(index => page.cases[index]!.id)).toEqual([sha("sport"), split, apart]);
  const sport = page.cases.find(one => one.id === sha("sport"))!;
  expect(sport.sides!.map(side => side.title)).toEqual([`${HOSTILE_TITLE} sport`, `${HOSTILE_TITLE} sport`]);
  const sealed = (rulings: Record<string, "same" | "skip">) => {
    const facts = deriveFacts(page, rulings);
    return page.cases.flatMap((one, index) => facts.sealed[index] ? [one.id] : []).sort();
  };
  expect(sealed({})).toEqual([sha("sport"), split, apart].sort());
  expect(sealed({ [split]: "same", [sha("sport")]: "skip" })).toEqual([sha("sport"), apart].sort());
});

test("each prompt is one arm, the first reading of a repeat is kept, and agreement is counted", async () => {
  const input = await frozenInput();
  const reworded = { ...input, prompt: { ...input.prompt, system: `${input.prompt.system}\nExamples first.` } };
  const no = () => accepted("NO");
  const yes = () => accepted("YES");
  const page = await buildReportPage(await reportSources([
    runFolder(reworded, yes, { runId: "3" }), runFolder(input, yes, { runId: "2" }), runFolder(input, no, { runId: "1" }),
  ]), at);
  expect(page.arms.map(arm => [arm.label, arm.run_ids])).toEqual([["old prompt", ["1", "2"]], ["new prompt", ["3"]]]);
  expect(page.arms[0]!.id).not.toBe(page.arms[1]!.id);
  expect(page.readings.filter(one => one.arm === 0).every(one => one.verdict === "NO")).toBe(true);
  expect(page.about.repeated).toEqual(input.settings.models.map((_, judge) =>
    ({ judge, total: input.cases.length, changed: input.cases.length })));
});

test("cleaned reasons and server timings are read, and each kind of changed character is named", () => {
  const raw = "Trump\u2019s \u2014 caf\u00e9 \u673a \u{1f600} costs \u20b95";
  expect(listReasonChanges(raw, null, 140).sort())
    .toEqual(["accent", "dash", "emoji", "other script", "quote mark", "symbol"]);
  const timings = { prompt_n: 300, prompt_ms: 3000, predicted_n: 170, predicted_ms: 34000 };
  const reading = accepted("NO", "Trump's - cafe fires.");
  if (reading.state !== "accepted") throw new Error("unreachable");
  expect(readPageReading({ ...reading, reason_cleaned: true, timings,
    answer: JSON.stringify({ verdict: "NO", reason: "Trump\u2019s \u2014 cafe fires." }) }, 140)).toMatchObject({
    state: "accepted", reason: "Trump's - cafe fires.", raw_reason: "Trump\u2019s \u2014 cafe fires.",
    changes: ["quote mark", "dash"], timings,
  });
});

/** Ten pairs ruled same, plus the planted case: judge 0 is today's judge and gets three right. */
function pickOf(ahead: number, planted: Verdict, unread = false) {
  const cases = [...Array.from({ length: 10 }, (_, i) => `p${i}`), "planted"].map((id): PageCase => ({
    id, kind: id === "planted" ? "known" : "pair", expected: id === "planted" ? "NO" : null, sides: null, pair: null,
    in_prompt: null, other_text_runs: [],
  }));
  const readings = [0, 1].flatMap(judge => cases.map((one, index): PageReading => ({
    arm: 0, judge, case: index, state: "accepted",
    verdict: one.id === "planted" ? judge === 1 ? planted : "NO" : index < 3 + judge * ahead ? "YES" : "NO",
    reason: null, raw_reason: null, changes: [], refusal: null, failure: null, finish: null, seconds: 1, cpu: null,
    prompt_tokens: null, completion_tokens: null, thought_tokens: null, timings: null, thinking: "", answer: "",
  })));
  if (unread) readings.push({ ...readings.at(-1)!, state: "pending", verdict: null });
  const page = {
    cases, readings, queue: [], planted_case: "planted", pick_margin: 4, arms: [{ judges: [0, 1] }],
    judges: [{ current: true }, { current: false }],
  } as unknown as ReportPage;
  return pickJudge(page, deriveFacts(page, Object.fromEntries(cases.map(one => [one.id, "same" as const]))));
}

test("the current judge stays unless a complete one gets four more ruled pairs right and passes the planted case", () => {
  expect(pickOf(3, "NO")).toMatchObject({ leader: 0, replaces: false, closest: { margin: 3, shared: 10 } });
  expect(pickOf(4, "NO")).toMatchObject({ leader: 1, replaces: true });
  expect(pickOf(5, "YES")).toMatchObject({ leader: 0, replaces: false, closest: { margin: 5, planted: "failed" } });
  expect(pickOf(5, "NO", true)).toMatchObject({ leader: 0, replaces: false, closest: { complete: false } });
});

test("the order of two judges flips at the merge cost their errors give", () => {
  const tally = (missed_repeat: number, wrong_merge: number) => ({ right: 0, missed_repeat, wrong_merge, unread: 0, total: 0 });
  expect(breakEven(tally(1, 5), tally(10, 0))).toEqual({ cost: 1.8, above: "challenger" });
  expect(breakEven(tally(10, 0), tally(1, 5))).toEqual({ cost: 1.8, above: "current" });
  expect(breakEven(tally(1, 2), tally(10, 2))).toBeNull();
});

test("the queue takes folding pairs not every judge called the same, heaviest first up to its limit", () => {
  const pair = (name: string, weight: number, more: Partial<QueueCandidate> = {}): QueueCandidate =>
    ({ key: sha(name), weight, folds: true, all_same: false, ...more });
  const pairs = [pair("light", 1), pair("tie-one", 5), pair("same", 99, { all_same: true }), pair("heavy", 9),
    pair("apart", 50, { folds: false }), pair("tie-two", 5)];
  const order = queueRulings(pairs, 3);
  expect(order[0]).toBe(sha("heavy"));
  expect(order.slice(1).sort()).toEqual([sha("tie-one"), sha("tie-two")].sort());
  expect(queueRulings([...pairs].reverse(), 3)).toEqual(order);
});

test("ruling narrows today's range only by the unknown pairs that fold today", () => {
  const pair = (name: string, truth: LineTruth, weight: number, today: boolean) =>
    ({ key: name, truth, weight, together: { rules: [today], one_line: [today] } });
  const pairs = [pair("known", "same", 70, true), pair("unknown", "unknown", 30, true),
    pair("elsewhere", "unknown", 50, false)];
  expect(narrowByRuling(pairs, 0, ["elsewhere", "unknown", "known"])).toEqual([30, 0, 0]);
});

test("the rulings the page exports are the rulings the renderer reads", () => {
  const exported = rulingsDocument(RULINGS_VERSION, { [sha("b")]: "skip", [sha("a")]: "same", [sha("c")]: "maybe" as never });
  expect(RulingsSchema.parse(JSON.parse(JSON.stringify(exported))).rulings).toEqual(
    [sha("a"), sha("b")].sort().map(pair_key => ({ pair_key, ruling: pair_key === sha("a") ? "same" : "skip" })));
});

test("analysis numbers are checked, unruled pairs leave the evidence, and a wrong name rejects the file", async () => {
  const { input, run, apart, split } = await twoPairRun();
  const page = await buildReportPage(await reportSources([run], rulingsOf({ [apart]: "different", [split]: "same" })), at);
  const judge = input.settings.models[0]!.key;
  const file = (claim: object, more: object = {}) => JSON.stringify({
    version: ANALYSIS_VERSION, written_at: "2026-12-29T09:00:00Z", rulings_seen: 2, headline: "Keep it.",
    claims: [{ id: "one", tab: "verdict", text: "Right twice.", ...claim }], ...more,
  });
  const checked = checkAnalysis(file({
    pairs: [apart.slice(0, 12), sha("sport")],
    numbers: [{ label: "right", value: 2, metric: "ruled_right", judge },
      { label: "missed", value: 1, metric: "missed_repeats", judge },
      { label: "median", value: 1, metric: "median_seconds", judge }],
  }), "analysis.json", page);
  expect(checked).toMatchObject({ state: "ready", claims: [{
    cases: [page.cases.findIndex(one => one.id === apart)], unruled_skipped: 1,
    numbers: [{ matches: true }, { matches: false, actual: 0 }, { matches: true }],
  }] });
  const rejects = (text: string, problem: RegExp) =>
    expect(checkAnalysis(text, "analysis.json", page)).toMatchObject({ state: "rejected", problem: expect.stringMatching(problem) });
  rejects(file({ filter: { judge: "llama" } }), /No judge is named llama/u);
  rejects(file({ numbers: [{ label: "b", value: 1, metric: "bucket_reasons", judge }] }), /bucket_reasons needs bucket/u);
  rejects(file({}, { assignments: [{ arm: page.arms[0]!.id, judge, case: split, bucket: "dates" }] }), /No bucket dates/u);
  rejects("{", /^Not JSON/u);
});

test("hostile text reaches the page only as data, under a policy that allows no network", async () => {
  const { run, split } = await twoPairRun();
  const page = await buildReportPage(await reportSources([run], rulingsOf({ [split]: "same" })), at);
  const assets = await bundlePageAssets();
  const html = renderReportHtml(page, assets);
  const script = html.split("<script>")[1]!.split("</script>")[0]!;
  const style = html.split("<style>")[1]!.split("</style>")[0]!;
  const hash = (text: string) => createHash("sha256").update(text).digest("base64");
  expect(html).toContain(`default-src 'none'; script-src 'sha256-${hash(script)}'; style-src 'sha256-${hash(style)}';`);
  expect(html.match(/<script/gu)).toHaveLength(2);
  const markup = html.replace(/<script[^>]*>[\s\S]*?<\/script>|<style>[\s\S]*?<\/style>/gu, "");
  expect(markup).not.toMatch(/<img|<a\s|\s(src|href|style)\s*=/u);
  expect(style).not.toMatch(/@import|url\(\s*["']?https?:/u);
  expect(script).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon)\b/u);
  const data = JSON.parse(html.split('<script type="application/json" id="report-data">')[1]!.split("</script>")[0]!) as ReportPage;
  const titles = data.cases.flatMap(one => one.sides?.flatMap(side => [side.title, side.summary]) ?? []);
  expect(titles).toContain(`${HOSTILE_TITLE} sport`);
  expect(titles.some(text => text?.startsWith(HOSTILE_SUMMARY))).toBe(true);
});
