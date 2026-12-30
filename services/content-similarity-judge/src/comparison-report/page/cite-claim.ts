/** Which marks on a tab does the chosen claim point at? */
import type { Outcome, PageClaim, ReportPage } from "../declare-report-page";
import { shortCpu } from "../format-values";
import type { ReportContext } from "./declare-report-context";

const OUTCOME_OF: Record<string, Outcome> = {
  ruled_right: "right", missed_repeats: "missed_repeat", wrong_merges: "wrong_merge",
};
export type ChangeSide = "newly_right" | "newly_wrong";
export type ChangeError = "missed_repeat" | "wrong_merge";

export function chosenClaim(ctx: ReportContext): PageClaim | null {
  const { analysis } = ctx.page;
  const id = ctx.view.get().claim;
  return analysis.state === "ready" && id !== null ? analysis.claims.find(one => one.id === id) ?? null : null;
}

/** The judges a claim is about: the one its filter names, then those its numbers name. */
export const citedJudges = (claim: PageClaim) =>
  [...new Set([claim.filter.judge, ...claim.numbers.map(number => number.judge)].filter((judge): judge is number => judge !== null))];

/** Outcome bar segments as `arm:judge:outcome`; a count of read pairs cites the judge's whole bar. */
export function citedSegments(claim: PageClaim, compared: number): Set<string> {
  const cited = new Set<string>();
  for (const { metric, judge, arm } of claim.numbers) {
    if (judge === null) continue;
    const outcomes = OUTCOME_OF[metric] ? [OUTCOME_OF[metric]] : metric === "ruled_read" ? ["right", "missed_repeat", "wrong_merge"] : [];
    for (const outcome of outcomes) cited.add(`${arm ?? compared}:${judge}:${outcome}`);
  }
  const { judge, arm, outcome } = claim.filter;
  if (judge !== null && outcome !== null) cited.add(`${arm ?? compared}:${judge}:${outcome}`);
  return cited;
}

/**
 * Prompt change bars as `judge:side:error`: the changes a number counts, the bars holding the cited pairs, or
 * else every bar of the judges the claim is about. `holds` names a judge's bar that a pair sits in.
 */
export function citedChanges(
  claim: PageClaim, holds: (judge: number, at: number) => `${ChangeSide}:${ChangeError}` | null,
): Set<string> {
  const cited = new Set<string>();
  const both = (judge: number, side: ChangeSide) => ["missed_repeat", "wrong_merge"].forEach(error => cited.add(`${judge}:${side}:${error}`));
  for (const { metric, judge } of claim.numbers) {
    if (judge === null) continue;
    if (metric === "newly_right" || metric === "newly_wrong") both(judge, metric);
    if (metric === "wrong_merges") cited.add(`${judge}:newly_wrong:wrong_merge`);
    if (metric === "missed_repeats") cited.add(`${judge}:newly_wrong:missed_repeat`);
  }
  if (cited.size > 0) return cited;
  for (const judge of citedJudges(claim)) {
    const bars = claim.cases.flatMap(at => holds(judge, at) ?? []);
    for (const bar of bars) cited.add(`${judge}:${bar}`);
    if (bars.length === 0) {
      both(judge, "newly_right");
      both(judge, "newly_wrong");
    }
  }
  return cited;
}

/** Reason bars a claim points at: those its filter names (holding its outcome) and any bucket it counts. */
export function citesBar(claim: PageClaim, judge: number, bucket: string, holds: (outcome: Outcome) => boolean): boolean {
  if (claim.numbers.some(number => number.metric === "bucket_reasons" && number.judge === judge && number.bucket === bucket)) return true;
  const { filter } = claim;
  if (filter.judge === null && filter.bucket === null && filter.outcome === null) return false;
  return (filter.judge === null || filter.judge === judge) && (filter.bucket === null || filter.bucket === bucket)
    && (filter.outcome === null || holds(filter.outcome));
}

/** CPU rows as `judge:CPU` that a claim's numbers about seconds name. */
export const citedCpuRows = (claim: PageClaim) => new Set(claim.numbers
  .flatMap(({ judge, cpu }) => judge !== null && cpu !== null ? [`${judge}:${shortCpu(cpu)}`] : []));

/** The class a mark takes when a claim cites some of this chart's marks. */
export const citeClass = (anyCited: boolean, cited: boolean) => !anyCited ? "" : cited ? " cited" : " dim";

/** A judge's name in one word, when no other judge in the report starts with it. */
export function familyName(page: ReportPage, judge: number) {
  const first = page.judges[judge]!.short.split(" ")[0]!;
  return page.judges.filter(one => one.short.split(" ")[0] === first).length === 1 ? first : page.judges[judge]!.short;
}
