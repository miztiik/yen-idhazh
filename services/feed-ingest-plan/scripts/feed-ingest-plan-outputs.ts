/** Expose only exact current planner metadata paths and bounded native history inputs. */
import { randomUUID } from "node:crypto";
import { appendFile } from "node:fs/promises";
import type { LedgerRegistration } from "../../../packages/ledger-file-writer/src/index";
import { RelativePathSchema } from "../src/config/service-settings";
import { plannerReceiptsForDelivery, validateLedgerFilePath } from "./feed-ingest-plan-verification";
import { PlanResponseSchema } from "../src/api/plan-response.schema";

export function createExecutionOutputs(raw: unknown, registrations: {
  discovered_articles: LedgerRegistration; selected_articles: LedgerRegistration; rejected_articles: LedgerRegistration;
  feed_health_state: LedgerRegistration; plan_runs: LedgerRegistration;
}): Record<string, string> {
  const summary = PlanResponseSchema.parse(raw);
  const receipts = plannerReceiptsForDelivery(summary);
  const paths: string[] = [];
  for (const key of ["discovered_articles", "selected_articles", "rejected_articles", "feed_health_state", "plan_runs"] as const) {
    const result = receipts[key];
    if (result === undefined) {
      if (summary.planning_complete) throw new Error("Completed run lacks an explicit planner ledger result");
      continue;
    }
    for (const file of result.files) {
      paths.push(validateLedgerFilePath(file.path, file.file_id, file.covers, registrations[key]));
    }
  }
  if (new Set(paths).size !== paths.length || summary.planning_complete !== (summary.status === "completed")) throw new Error("Planner output identity or completion differs");
  if (summary.files.plan_runs?.status !== "written") throw new Error("Planner output lacks its native run outcome");
  return {
    status: summary.status, planning_complete: String(summary.planning_complete), run_id: summary.run_id, date: summary.date,
    selected_count: String(summary.selected_count), dispatch_count: String(summary.dispatch_count),
    matrix: JSON.stringify({ include: Array.from({ length: summary.dispatch_count }, (_, worker_assignment) => ({ worker_assignment })) }),
    current_run_files: JSON.stringify(paths),
    selected_articles_artifact: summary.selected_articles_artifact === null ? "" : RelativePathSchema.parse(summary.selected_articles_artifact),
  };
}
export async function writeGitHubOutputs(path: string, outputs: Readonly<Record<string, string>>) {
  if (!path) throw new Error("Output file is required");
  const lines = Object.entries(outputs).map(([key, value]) => {
    if (!/^[a-z][a-z0-9_]*$/.test(key) || value.includes("\0")) throw new Error("Invalid output key or NUL value");
    let delimiter: string;
    do { delimiter = `output_${randomUUID().replaceAll("-", "")}`; } while (value.includes(delimiter));
    return `${key}<<${delimiter}\n${value.replaceAll("\r\n", "\n").replaceAll("\r", "\n")}\n${delimiter}\n`;
  });
  await appendFile(path, lines.join(""), "utf8");
}
