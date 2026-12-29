/** Render the comparison report from one frozen input, its result files, the replay days and any rulings. */
import { existsSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { REPORT_INDEX_VERSION, ReportIndexSchema } from "./declare-canary-report";
import { REPO_ROOT, resolvePrivateEvaluationOutput } from "./freeze-similarity-evaluation";
import { readCanaryReport, type ReportPaths } from "./read-canary-report";
import { renderCanaryMatrixReport } from "./render-canary-matrix-report";
import { matrixJson, writeMatrixFile } from "./stage-canary-matrix-cli";
import { isProvisional, summarizeCanaryReport, summarizeRun } from "./summarize-canary-report";

export const DEFAULT_REPORT_DIR = join(REPO_ROOT, "backend", "var", "similarity-comparison");
const INDEX_FILE = "index.json";

/** Writes a new report beside its history index; an existing report is never overwritten. */
export async function writeCanaryReport(paths: ReportPaths, output: string, now = new Date()) {
  const files = await readCanaryReport(paths);
  const model = summarizeCanaryReport(files, now);
  const stamp = model.rendered_at.replace(/[-:.]/gu, "");
  const reportFile = `report-${stamp}-${model.run_ids.at(-1) ?? "unread"}.html`;
  const reportPath = resolvePrivateEvaluationOutput(output, reportFile);
  if (existsSync(reportPath)) throw new Error(`${reportFile} already exists; render again`);
  const index = Bun.file(resolvePrivateEvaluationOutput(output, INDEX_FILE));
  const earlier = await index.exists() ? ReportIndexSchema.parse(await index.json()).runs : [];
  const runs = [...earlier, summarizeRun(model, reportFile)].slice(-files.settings.history_runs);
  const [css, client] = await Promise.all(["canary-matrix-report.css", "canary-matrix-report-client.js"]
    .map(name => Bun.file(join(import.meta.dir, name)).text()));
  await writeMatrixFile(output, reportFile, await renderCanaryMatrixReport(model, runs, { css: css!, client: client! }));
  await writeMatrixFile(output, INDEX_FILE, matrixJson(ReportIndexSchema.parse({ version: REPORT_INDEX_VERSION, runs })));
  return { reportPath, model };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({ options: {
      input: { type: "string" }, results: { type: "string" }, replay: { type: "string" },
      rulings: { type: "string" }, output: { type: "string" },
    } });
    const { input, results, replay, rulings, output = DEFAULT_REPORT_DIR } = values;
    if (!input || !results || !replay) {
      throw new Error("Use --input FILE --results DIR --replay DIR [--rulings FILE] [--output DIR]");
    }
    const { reportPath, model } = await writeCanaryReport({ input, results, replay, rulings }, output);
    const { coverage, pick } = model;
    writeEventLine({ event: "canary_matrix_report", pick: pick.model, replaces: pick.replaces,
      provisional: isProvisional(model), ...coverage, queue: model.queue.length });
    console.log(`Report: ${relative(process.cwd(), reportPath).split(sep).join("/")}`);
  } catch (error) {
    writeLogLine(`The report was not written: ${error instanceof Error ? error.message : "unknown error"}`);
    process.exitCode = 1;
  }
}
