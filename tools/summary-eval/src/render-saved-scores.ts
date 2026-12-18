/** How are saved summary faithfulness and UniEval scores rendered for GitHub Step Summary? */
import type { PipelineError } from "./contracts/summary-eval-artifacts.schema";
import type { PairEvaluationOutcomes } from "./evaluate-summary-pair";

export interface SavedSummaryItem {
  readonly key: string;
  readonly outcomes: PairEvaluationOutcomes;
  readonly errors: PipelineError[];
}

function describeScore(value: number | null | undefined): string {
  return value === null || value === undefined ? "Not available" : String(value);
}

function describeError(error: PipelineError): string {
  const cause = error.source_code === null ? "" : ` / \`${error.source_code}\``;
  const http = error.http_status === null ? "" : ` (HTTP ${error.http_status})`;
  return `\`${error.code}\`${cause}${http}`;
}

export function renderSavedScoresReport(
  summaries: readonly SavedSummaryItem[],
  workflowErrors: readonly PipelineError[],
): string {
  const lines: string[] = [
    "## Native summary evaluation",
    "",
    "### Saved summary scores",
    "",
  ];

  summaries.forEach((summary, idx) => {
    const itemNum = idx + 1;
    const hhem = summary.outcomes.faithfulness;
    const unieval = summary.outcomes.unieval;
    const scores = unieval?.scores ?? null;
    const consistencyMode = unieval?.effective_settings !== null && unieval?.effective_settings !== undefined
      ? `\`${unieval.effective_settings.consistency_source_mode}\``
      : "Not available";

    lines.push(
      `#### Item ${itemNum}`,
      "",
      `**Table B${itemNum} - HHEM**`,
      "",
      "| Id | Metric | HHEM | Evaluator status |",
      "| --- | --- | --- | --- |",
      `| B${itemNum}.1 | Faithfulness | ${describeScore(hhem?.hhem)} | ${hhem?.status ?? "not available"} |`,
      "",
      `**Table C${itemNum} - UniEval**`,
      "",
      "| Id | Metric | UniEval | Evaluator status | Consistency mode |",
      "| --- | --- | --- | --- | --- |",
    );

    (["fluency", "coherence", "consistency", "relevance"] as const).forEach((dimension, dimIdx) => {
      const score = scores?.[dimension] ?? null;
      const status = score !== null
        ? "Complete"
        : dimension === "relevance"
        ? `Skipped: ${unieval?.relevance_skip_reason === "disabled" ? "disabled" : "no reference"}`
        : unieval?.errors.some(error => error.dimension === dimension)
        ? "Failed"
        : "No result";
      const label = `${dimension.charAt(0).toUpperCase()}${dimension.slice(1)}`;
      lines.push(
        `| C${itemNum}.${dimIdx + 1} | ${label} | ${describeScore(score)} | ${status} | ${
          dimension === "consistency" ? consistencyMode : "-"
        } |`,
      );
    });
    lines.push("");
  });

  lines.push("");

  summaries.forEach((summary, idx) => {
    const itemNum = idx + 1;
    if (summary.outcomes.faithfulness !== null) {
      for (const hhemErr of summary.outcomes.faithfulness.errors) {
        lines.push(`- Item ${itemNum} HHEM: \`${hhemErr.code}\`.`);
      }
    }
    if (summary.outcomes.unieval !== null) {
      for (const uniErr of summary.outcomes.unieval.errors) {
        const detail = uniErr.input_tokens !== null
          ? ` (${uniErr.input_tokens} assembled input tokens; configured allowance ${uniErr.allowed_tokens})`
          : "";
        lines.push(`- Item ${itemNum} UniEval ${uniErr.dimension ?? "request"}: \`${uniErr.code}\`${detail}.`);
      }
    }
    for (const itemErr of summary.errors) {
      lines.push(`- Item ${itemNum} ${itemErr.service}: ${describeError(itemErr)}.`);
    }
  });

  for (const wfErr of workflowErrors) {
    lines.push(`- ${wfErr.service} ${wfErr.phase}: ${describeError(wfErr)}.`);
  }

  if (summaries.length === 0) {
    lines.push("No saved source/summary pair was accepted; neither evaluator was called.");
  }

  return `${lines.join("\n")}\n`;
}
