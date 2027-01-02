/** How did each judge do under each prompt on the ruled and known cases, and which judge does the pick rule name? */
import { quantile } from "d3-array";
import type { PageReading, ReportPage } from "./declare-report-page";
import type { ReportFacts } from "./derive-report-facts";
import { gradeVerdict } from "./grade-reading";

export type Tally = { right: number; missed_repeat: number; wrong_merge: number; unread: number; total: number };
export type Planted = "passed" | "failed" | "not read";
export type ReadingCounts = {
  scheduled: number; done: number; accepted: number; refused: number; cleaned: number; timeout: number;
  failed: number; pending: number;
};
export type Challenger = { judge: number; margin: number; shared: number; planted: Planted; complete: boolean };
export type JudgePick = {
  leader: number | null; current: number | null; replaces: boolean; needed: number;
  /** The judge that came closest to replacing the current one. */
  closest: Challenger | null;
  /** Ruled pairs the judges read under the compared prompt. */
  ruled: number;
};

const emptyTally = (): Tally => ({ right: 0, missed_repeat: 0, wrong_merge: 0, unread: 0, total: 0 });

/** Ruled pairs, or known cases, that this judge was asked under this prompt. */
export const askedCases = (page: ReportPage, facts: ReportFacts, arm: number, judge: number, kind: "pair" | "known") =>
  page.cases.flatMap((one, at) => one.kind === kind && facts.truth[at] !== null && facts.reading(arm, judge, at) ? [at] : []);

export function tallyCases(
  page: ReportPage, facts: ReportFacts, arm: number, judge: number, cases: readonly number[], weighted = false,
): Tally {
  const tally = emptyTally();
  for (const at of cases) {
    const outcome = gradeVerdict(facts.reading(arm, judge, at)?.verdict ?? null, facts.truth[at]!);
    if (outcome === "unruled") continue;
    const weight = weighted ? page.cases[at]!.pair?.weight ?? 0 : 1;
    tally[outcome] += weight;
    tally.total += weight;
  }
  return tally;
}

export const withoutMirrored = (page: ReportPage, cases: readonly number[]) =>
  cases.filter(at => page.cases[at]!.in_prompt === null);

export function plantedResult(page: ReportPage, facts: ReportFacts, arm: number, judge: number): Planted {
  const at = page.cases.findIndex(one => one.id === page.planted_case);
  const verdict = at < 0 ? null : facts.reading(arm, judge, at)?.verdict ?? null;
  if (verdict === null) return "not read";
  return gradeVerdict(verdict, facts.truth[at]!) === "right" ? "passed" : "failed";
}

export const readingsOf = (page: ReportPage, arm: number, judge: number) =>
  page.readings.filter(one => one.arm === arm && one.judge === judge);

export function countReadings(readings: readonly PageReading[]): ReadingCounts {
  const count = (test: (one: PageReading) => boolean) => readings.filter(test).length;
  return {
    scheduled: readings.length, done: count(one => one.state !== "pending"),
    accepted: count(one => one.state === "accepted"), refused: count(one => one.state === "refused"),
    cleaned: count(one => one.state === "accepted" && one.changes.length > 0),
    timeout: count(one => one.state === "timeout"), failed: count(one => one.state === "failed"),
    pending: count(one => one.state === "pending"),
  };
}

export function summarizeSeconds(readings: readonly PageReading[]) {
  const seconds = readings.flatMap(one => one.seconds === null ? [] : [one.seconds]).sort((a, b) => a - b);
  if (seconds.length === 0) return null;
  const total = seconds.reduce((sum, value) => sum + value, 0);
  return {
    n: seconds.length, median: quantile(seconds, 0.5)!, p95: quantile(seconds, 0.95)!, total, mean: total / seconds.length,
  };
}

/** Median tokens a second by the server's own prompt or answer timings; null when none were recorded. */
export function medianTokenRate(readings: readonly PageReading[], stage: "prompt" | "predicted"): number | null {
  const rates = readings.flatMap(one => {
    const [n, ms] = [one.timings?.[`${stage}_n`], one.timings?.[`${stage}_ms`]];
    return n && ms ? [1000 * n / ms] : [];
  }).sort((a, b) => a - b);
  return rates.length ? quantile(rates, 0.5)! : null;
}

/** Ruled pairs both judges answered: how many more the first got right than the second. */
export function compareOnShared(
  page: ReportPage, facts: ReportFacts, arm: number, judge: number, other: number,
): { margin: number; shared: number } {
  const shared = askedCases(page, facts, arm, judge, "pair").filter(at =>
    facts.reading(arm, judge, at)?.verdict != null && facts.reading(arm, other, at)?.verdict != null);
  const right = (who: number) => tallyCases(page, facts, arm, who, shared).right;
  return { margin: right(judge) - right(other), shared: shared.length };
}

/**
 * The current judge stays unless another, having read everything asked, gets `pick_margin` more of the ruled pairs
 * right than it on the pairs both answered and passes the planted-instruction case.
 */
export function pickJudge(page: ReportPage, facts: ReportFacts): JudgePick {
  const arm = facts.primaryArm;
  const judges = page.arms[arm]!.judges;
  const current = facts.current !== null && judges.includes(facts.current) ? facts.current : null;
  const complete = (judge: number) => countReadings(readingsOf(page, arm, judge)).pending === 0;
  const right = (judge: number) => tallyCases(page, facts, arm, judge, askedCases(page, facts, arm, judge, "pair")).right;
  const challengers: Challenger[] = current === null ? [] : judges.filter(judge => judge !== current).map(judge => ({
    judge, ...compareOnShared(page, facts, arm, judge, current), planted: plantedResult(page, facts, arm, judge),
    complete: complete(judge),
  })).sort((a, b) => b.margin - a.margin || right(b.judge) - right(a.judge));
  const winner = challengers.find(one => one.complete && one.margin >= page.pick_margin && one.planted === "passed");
  const ruled = new Set(judges.flatMap(judge => askedCases(page, facts, arm, judge, "pair"))).size;
  const best = [...judges].filter(complete).sort((a, b) => right(b) - right(a))[0] ?? null;
  return {
    leader: winner?.judge ?? current ?? best, current, replaces: winner !== undefined, needed: page.pick_margin,
    closest: winner ?? challengers[0] ?? null, ruled,
  };
}

/** The merge cost, in missed repeats, above which one judge costs less than the other; null if the order never flips. */
export function breakEven(current: Tally, challenger: Tally): { cost: number; above: "challenger" | "current" } | null {
  const merges = current.wrong_merge - challenger.wrong_merge;
  if (merges === 0) return null;
  const cost = (challenger.missed_repeat - current.missed_repeat) / merges;
  return cost <= 0 ? null : { cost, above: merges > 0 ? "challenger" : "current" };
}

export type PromptChange = {
  cases: number[];
  newly_right: { missed_repeat: number[]; wrong_merge: number[] };
  newly_wrong: { missed_repeat: number[]; wrong_merge: number[] };
  before: number;
  after: number;
};

/** Ruled pairs one judge answered under both prompts: which answers the newer prompt fixed or broke. */
export function comparePrompts(
  page: ReportPage, facts: ReportFacts, from: number, to: number, judge: number, keep: (at: number) => boolean,
): PromptChange {
  const change: PromptChange = {
    cases: [], newly_right: { missed_repeat: [], wrong_merge: [] }, newly_wrong: { missed_repeat: [], wrong_merge: [] },
    before: 0, after: 0,
  };
  for (const at of askedCases(page, facts, to, judge, "pair")) {
    const old = facts.reading(from, judge, at)?.verdict ?? null;
    const now = facts.reading(to, judge, at)?.verdict ?? null;
    if (old === null || now === null || !keep(at)) continue;
    const [before, after] = [gradeVerdict(old, facts.truth[at]!), gradeVerdict(now, facts.truth[at]!)];
    change.cases.push(at);
    change.before += before === "right" ? 1 : 0;
    change.after += after === "right" ? 1 : 0;
    if (before !== "right" && after === "right") change.newly_right[before as "missed_repeat" | "wrong_merge"].push(at);
    if (before === "right" && after !== "right") change.newly_wrong[after as "missed_repeat" | "wrong_merge"].push(at);
  }
  return change;
}
