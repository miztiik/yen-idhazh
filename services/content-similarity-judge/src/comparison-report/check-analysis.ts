/** Do the analysis file's names point at this report's cases, and do its numbers match what the data says? */
import { quantile } from "d3-array";
import { AnalysisSchema, type Analysis, type AnalysisNumber } from "./declare-analysis";
import type { PageAnalysis, PageClaim, PageClaimNumber, PageReading, ReportPage } from "./declare-report-page";
import { deriveFacts, foldFigures, type ReportFacts } from "./derive-report-facts";
import { shortCpu } from "./format-values";
import { askedCases, comparePrompts, readingsOf, summarizeSeconds, tallyCases } from "./score-judges";

class AnalysisProblem extends Error {}

function resolvers(page: ReportPage, buckets: Analysis["buckets"]) {
  const found = <T>(value: T | undefined, what: string): T => {
    if (value === undefined) throw new AnalysisProblem(what);
    return value;
  };
  const arm = (run: string) => found([...page.arms.keys()].find(at => page.arms[at]!.run_ids.includes(run)),
    `No prompt in this report was asked by run ${run}; its runs are ${page.arms.flatMap(one => one.run_ids).join(", ")}`);
  const judge = (key: string) => found([...page.judges.keys()].find(at => page.judges[at]!.key === key),
    `No judge is named ${key}; the judges are ${page.judges.map(one => one.key).join(", ")}`);
  const at = (ref: string) => {
    const exact = page.cases.findIndex(one => one.id === ref);
    if (exact >= 0) return exact;
    const matches = page.cases.flatMap((one, index) => one.id.startsWith(ref) ? [index] : []);
    if (matches.length > 1) throw new AnalysisProblem(`Case ${ref} names more than one case; give more characters`);
    return found(matches[0], `No case ${ref} is in this report`);
  };
  const bucket = (id: string) => found(buckets.find(one => one.id === id)?.id, `No bucket ${id} is declared`);
  return { arm, judge, at, bucket };
}

const perSecond = (readings: readonly PageReading[], tokens: "prompt" | "predicted") => {
  const rates = readings.flatMap(one => {
    const [n, ms] = [one.timings?.[`${tokens}_n`], one.timings?.[`${tokens}_ms`]];
    return n && ms ? [1000 * n / ms] : [];
  }).sort((a, b) => a - b);
  return rates.length ? quantile(rates, 0.5)! : null;
};

/** The number as the report computes it, or null when nothing was measured. */
function computeNumber(
  page: ReportPage, facts: ReportFacts, names: ReturnType<typeof resolvers>, number: AnalysisNumber,
  claimCases: readonly number[], assignments: { arm: number; judge: number; case: number; bucket: string }[],
): number | null {
  const arm = number.arm === undefined ? facts.primaryArm : names.arm(number.arm);
  if (number.line !== undefined && !page.line_values.includes(number.line)) {
    throw new AnalysisProblem(`Line ${number.line} was not replayed; use ${page.line_values.join(", ")}`);
  }
  if (number.metric === "ruled_pairs") return claimCases.filter(at => page.cases[at]!.kind === "pair").length;
  if (number.line !== undefined) {
    const figure = foldFigures(page, facts).find(one => one.arm === (number.line_arm ?? "rules") && one.value === number.line)!;
    const values = {
      stories_folded: figure.stories, wrong_folds_low: figure.wrong.low, wrong_folds_high: figure.wrong.high,
      repeats_folded_low: figure.repeats.low, repeats_folded_high: figure.repeats.high,
    };
    return values[number.metric as keyof typeof values] ?? null;
  }
  const judge = names.judge(number.judge!);
  const keep = (at: number) => !number.without_in_prompt || page.cases[at]!.in_prompt === null;
  const tally = () => tallyCases(page, facts, arm, judge, askedCases(page, facts, arm, judge, "pair").filter(keep));
  const readings = readingsOf(page, arm, judge).filter(one =>
    number.cpu === undefined || (one.cpu !== null && [one.cpu, shortCpu(one.cpu)].includes(number.cpu)));
  switch (number.metric) {
    case "ruled_right": return tally().right;
    case "ruled_read": return tally().total - tally().unread;
    case "missed_repeats": return tally().missed_repeat;
    case "wrong_merges": return tally().wrong_merge;
    case "known_right": return tallyCases(page, facts, arm, judge, askedCases(page, facts, arm, judge, "known").filter(keep)).right;
    case "median_seconds": return summarizeSeconds(readings)?.median ?? null;
    case "p95_seconds": return summarizeSeconds(readings)?.p95 ?? null;
    case "median_prompt_tps": return perSecond(readings, "prompt");
    case "median_answer_tps": return perSecond(readings, "predicted");
    case "refused_reasons": return readings.filter(one => one.refusal === "reason_characters").length;
    case "cleaned_reasons": return readings.filter(one => one.state === "accepted" && one.changes.length > 0).length;
    case "bucket_reasons": return assignments.filter(one => one.arm === arm && one.judge === judge
      && one.bucket === names.bucket(number.bucket!)
      && (number.verdict === undefined || facts.reading(arm, judge, one.case)?.verdict === number.verdict)).length;
    case "newly_right":
    case "newly_wrong": {
      const change = comparePrompts(page, facts, names.arm(number.from_arm!), arm, judge, keep);
      const moved = change[number.metric];
      return moved.missed_repeat.length + moved.wrong_merge.length;
    }
    default: return null;
  }
}

/** A stated number matches when the computed one rounds to it at the same number of decimals. */
const matches = (stated: number, actual: number | null) => actual !== null
  && Math.abs(actual - stated) <= 0.5 * 10 ** -(String(stated).split(".")[1]?.length ?? 0) + 1e-9;

function resolveClaim(
  page: ReportPage, facts: ReportFacts, names: ReturnType<typeof resolvers>, claim: Analysis["claims"][number],
  assignments: { arm: number; judge: number; case: number; bucket: string }[],
): PageClaim {
  const named = [...new Set(claim.pairs.map(names.at))];
  const cases = named.filter(at => facts.truth[at] !== null);
  const { judge, arm, outcome = null, verdict = null, bucket, line = null, line_arm = null, cpu = null } = claim.filter;
  const numbers = claim.numbers.map((number): PageClaimNumber => {
    const actual = computeNumber(page, facts, names, number, cases, assignments);
    return { label: number.label, value: number.value, actual, matches: matches(number.value, actual) };
  });
  return {
    id: claim.id, tab: claim.tab, text: claim.text, cases, unruled_skipped: named.length - cases.length, numbers,
    filter: {
      judge: judge === undefined ? null : names.judge(judge), arm: arm === undefined ? null : names.arm(arm),
      bucket: bucket === undefined ? null : names.bucket(bucket), outcome, verdict, line, line_arm, cpu,
    },
  };
}

function resolveAnalysis(analysis: Analysis, page: ReportPage): PageAnalysis {
  const names = resolvers(page, analysis.buckets);
  const facts = deriveFacts(page, page.rulings);
  const seen = new Set<string>();
  const assignments = analysis.assignments.map(one => {
    const resolved = { arm: names.arm(one.arm), judge: names.judge(one.judge), case: names.at(one.case), bucket: names.bucket(one.bucket) };
    const key = `${resolved.arm}:${resolved.judge}:${resolved.case}`;
    if (seen.has(key)) throw new AnalysisProblem(`${one.judge} on case ${one.case} is put in two buckets`);
    if (!facts.reading(resolved.arm, resolved.judge, resolved.case)) {
      throw new AnalysisProblem(`${one.judge} was not asked case ${one.case} under run ${one.arm}'s prompt`);
    }
    seen.add(key);
    return resolved;
  });
  return {
    state: "ready", written_at: analysis.written_at, rulings_seen: analysis.rulings_seen, headline: analysis.headline,
    buckets: analysis.buckets, assignments,
    claims: analysis.claims.map(claim => resolveClaim(page, facts, names, claim, assignments)),
  };
}

/** A file that breaks its contract is rejected whole; the report names why and keeps everything else. */
export function checkAnalysis(text: string, file: string, page: ReportPage): PageAnalysis {
  const rejected = (problem: string): PageAnalysis => ({ state: "rejected", file, problem });
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) return rejected(`Not JSON: ${error.message}`);
    throw error;
  }
  const parsed = AnalysisSchema.safeParse(document);
  if (!parsed.success) {
    const { issues } = parsed.error;
    const first = issues.slice(0, 3).map(issue => `${issue.path.join(".") || "file"}: ${issue.message}`).join("; ");
    return rejected(issues.length > 3 ? `${first}; and ${issues.length - 3} more` : first);
  }
  try {
    return resolveAnalysis(parsed.data, page);
  } catch (error) {
    if (error instanceof AnalysisProblem) return rejected(error.message);
    throw error;
  }
}

/** Claims whose numbers the data does not support, for the run log. */
export const mismatchedNumbers = (analysis: PageAnalysis) => analysis.state !== "ready" ? []
  : analysis.claims.flatMap(claim => claim.numbers.filter(number => !number.matches)
    .map(number => `${claim.id}: ${number.label} says ${number.value}, the data says ${number.actual ?? "nothing"}`));
