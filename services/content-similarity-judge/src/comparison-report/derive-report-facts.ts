/** What follows from the page's data and the rulings so far: each case's truth and seal, and the fold lines? */
import type { Ruling } from "../declare-canary-report";
import type { PageReading, ReportPage, Truth } from "./declare-report-page";
import { estimateFoldLines, type LineFigure, type LinePair } from "./estimate-fold-lines";
import { isDecided } from "./grade-reading";
import { resolvePairTruth } from "./resolve-pair-truth";

export type ReportFacts = {
  rulings: Readonly<Record<string, Ruling>>;
  reading: (arm: number, judge: number, at: number) => PageReading | undefined;
  readingsOfCase: (at: number) => readonly PageReading[];
  /** A known case's expected answer, or a pair's same or different ruling. */
  truth: (Truth | null)[];
  queued: boolean[];
  /** Queued and not yet ruled: its answers stay hidden. */
  sealed: boolean[];
  /** The judge the nightly job runs today, when it was compared. */
  current: number | null;
  /** The newest prompt today's judge has read, where the judges are compared. */
  primaryArm: number;
  ruledPairs: number;
};

export function deriveFacts(page: ReportPage, rulings: Readonly<Record<string, Ruling>>): ReportFacts {
  const index = new Map(page.readings.map(one => [`${one.arm}:${one.judge}:${one.case}`, one]));
  const byCase = page.cases.map((): PageReading[] => []);
  for (const one of page.readings) byCase[one.case]!.push(one);
  const queued = page.cases.map(() => false);
  for (const at of page.queue) queued[at] = true;
  const truth = page.cases.map((one): Truth | null => {
    if (one.kind === "known") return one.expected === "YES" ? "same" : "different";
    const ruling = rulings[one.id];
    return isDecided(ruling) ? ruling : null;
  });
  const currentAt = page.judges.findIndex(judge => judge.current);
  const current = currentAt < 0 ? null : currentAt;
  // A run that has only started does not take over the comparison until today's judge has read some of it.
  const readByCurrent = page.readings.filter(one => one.judge === current && one.state !== "pending").map(one => one.arm);
  return {
    rulings,
    reading: (arm, judge, at) => index.get(`${arm}:${judge}:${at}`),
    readingsOfCase: at => byCase[at]!,
    truth, queued,
    sealed: page.cases.map((one, at) => queued[at]! && truth[at] === null),
    current,
    primaryArm: readByCurrent.length ? Math.max(...readByCurrent) : page.arms.length - 1,
    ruledPairs: page.cases.filter((one, at) => one.kind === "pair" && truth[at] !== null).length,
  };
}

/** The judged pairs that stand for others in the fold-line estimates, each with its truth so far. */
export function linePairs(page: ReportPage, facts: ReportFacts): (LinePair & { key: string; at: number })[] {
  return page.cases.flatMap((one, at) => !one.pair || one.pair.weight <= 0 ? [] : [{
    key: one.id, at, weight: one.pair.weight, together: one.pair.together,
    truth: resolvePairTruth(facts.rulings[one.id] ?? null, facts.readingsOfCase(at).map(reading => reading.verdict),
      one.pair.nightly),
  }]);
}

export const foldFigures = (page: ReportPage, facts: ReportFacts): LineFigure[] => estimateFoldLines({
  pairs: linePairs(page, facts), days: page.days.filter(day => day.trusted), arms: page.line_arms,
  lineValues: page.line_values, today: page.today,
});
