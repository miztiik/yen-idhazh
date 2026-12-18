/** Which CLI entrypoint confirms generation process shutdown or evaluates saved summaries? */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import { loadWorkflowSettings } from "./contracts/workflow-settings.schema";
import { runScoreSavedEvaluation } from "./score-saved-summaries";
import { stopGenerationProcesses } from "./stop-generation-processes";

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
        "pid-file": { type: "string", multiple: true },
        requests: { type: "string" },
      },
      allowPositionals: true,
      strict: true,
    });
    const command = positionals[0];
    if (!values.root || positionals.length !== 1 || (command !== "stop-generation" && command !== "evaluate")) {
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

    if (command === "stop-generation") {
      const pidFiles = values["pid-file"] ?? [];
      if (pidFiles.length === 0 || values.requests !== undefined) {
        throw new WorkflowError("INPUT_INVALID", "input");
      }
      const errors = await stopGenerationProcesses(root, pidFiles, workflowSettings, controller.signal);
      for (const detail of errors) {
        process.stderr.write(`${JSON.stringify(detail)}\n`);
      }
      if (errors.length > 0) {
        process.exitCode = 1;
      }
      return;
    }

    if (!values.requests || (values["pid-file"]?.length ?? 0) > 0) {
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
        process.stderr.write(`${JSON.stringify(detail)}\n`);
      }
      process.exitCode = 1;
    }
  } catch (error) {
    const detail = error instanceof WorkflowError
      ? error.error
      : new WorkflowError("REPORT_FAILED", "report").error;
    process.stderr.write(`${JSON.stringify(detail)}\n`);
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}

if (import.meta.main) {
  await main();
}
