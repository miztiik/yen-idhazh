/** Render the comparison report from its run folders, the replay days, any rulings and the written analysis. */
import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { buildReportPage } from "./comparison-report/build-report-page";
import { checkAnalysis, mismatchedNumbers } from "./comparison-report/check-analysis";
import { deriveFacts } from "./comparison-report/derive-report-facts";
import { readReportSources, type ReportPaths, type ReportRoots } from "./comparison-report/read-report-sources";
import { bundlePageAssets, renderReportHtml } from "./comparison-report/render-report-page";
import { pickJudge } from "./comparison-report/score-judges";
import { DEFAULT_CONFIG_DIR, REPO_ROOT, resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { writeMatrixFile } from "./stage-canary-matrix-cli";

export const DEFAULT_REPORT_DIR = join(REPO_ROOT, "backend", "var", "similarity-comparison");

/** Writes a new report; an existing one is never overwritten. */
export async function writeComparisonReport(
  paths: ReportPaths & { analysis?: string }, output: string, now = new Date(),
  roots: ReportRoots = { repo: REPO_ROOT, config: DEFAULT_CONFIG_DIR },
) {
  let page = await buildReportPage(await readReportSources(paths, roots), now);
  if (paths.analysis !== undefined) {
    const file = paths.analysis.split(/[\\/]/u).at(-1)!;
    page = { ...page, analysis: checkAnalysis(await Bun.file(paths.analysis).text(), file, page) };
  }
  const stamp = page.rendered_at.replace(/[-:.]/gu, "");
  const latest = page.about.runs.map(run => run.run_id).filter(id => /^\d+$/u.test(id)).at(-1) ?? "unread";
  const reportFile = `report-${stamp}-${latest}.html`;
  const reportPath = resolvePrivateEvaluationOutput(output, reportFile);
  if (existsSync(reportPath)) throw new Error(`${reportFile} already exists; render again`);
  await writeMatrixFile(output, reportFile, renderReportHtml(page, await bundlePageAssets()));
  return { reportPath, page };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      results: { type: "string", multiple: true }, replay: { type: "string" }, rulings: { type: "string" },
      analysis: { type: "string" }, output: { type: "string" },
    } });
    const { results, replay, rulings, analysis, output = DEFAULT_REPORT_DIR } = values;
    if (!results?.length || !replay) {
      throw new Error("Use --results DIR [--results DIR] --replay DIR [--rulings FILE] [--analysis FILE] [--output DIR]");
    }
    const { reportPath, page } = await writeComparisonReport({ results, replay, rulings, analysis }, output);
    const facts = deriveFacts(page, page.rulings);
    const pick = pickJudge(page, facts);
    writeEventLine({ event: "canary_matrix_report", pick: pick.leader === null ? null : page.judges[pick.leader]!.key,
      replaces: pick.replaces, ruled: facts.ruledPairs, readings: page.readings.filter(one => one.state !== "pending").length,
      scheduled: page.readings.length, analysis: page.analysis.state,
      prompts: page.arms.map(arm => ({ id: arm.id, label: arm.label, runs: arm.run_ids })) });
    console.log(`Report: ${relative(process.cwd(), reportPath).split(sep).join("/")}`);
    for (const line of mismatchedNumbers(page.analysis)) writeLogLine(`The analysis disagrees with the data: ${line}`);
    if (page.analysis.state === "rejected") {
      writeLogLine(`The analysis was not used: ${page.analysis.problem}`);
      process.exitCode = 2;
    }
  } catch (error) {
    writeLogLine(`The report was not written: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
