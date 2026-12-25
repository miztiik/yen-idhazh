/** Which CLI entrypoint evaluates saved summaries after generation has exited? */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import { loadWorkflowSettings } from "./contracts/workflow-settings.schema";
import { runScoreSavedEvaluation } from "./score-saved-summaries";

async function main(): Promise<void> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.on("SIGINT", abort);
  process.on("SIGTERM", abort);
  try {
    const { values, positionals } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        root: { type: "string" },
        requests: { type: "string" },
      },
      allowPositionals: true,
      strict: true,
    });
    const command = positionals[0];
    if (!values.root || !values.requests || positionals.length !== 1 || command !== "evaluate") {
      throw new WorkflowError("INPUT_INVALID", "input");
    }
    const root = resolve(values.root);
    process.chdir(root);
    let workflowSettings: ReturnType<typeof loadWorkflowSettings>;
    try {
      workflowSettings = loadWorkflowSettings(root);
    } catch {
      throw new WorkflowError("INPUT_INVALID", "input");
    }

    const { ok, errors } = await runScoreSavedEvaluation({
      root,
      requestsPath: resolve(root, values.requests),
      workflowSettings,
      signal: controller.signal,
    });
    if (!ok) {
      for (const detail of errors) {
        writeEventLine(detail);
      }
      process.exitCode = 1;
    }
  } catch (error) {
    const detail = error instanceof WorkflowError
      ? error.error
      : new WorkflowError("REPORT_FAILED", "report").error;
    writeEventLine(detail);
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}

if (import.meta.main) {
  await main();
}
