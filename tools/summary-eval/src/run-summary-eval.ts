/** Which visible preparation, generation, or evaluation task does the manual summary-eval CLI dispatch? */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";
import { prepareEvaluationAssets } from "./prepare-evaluation-run";
import { collectWorkflowPhase } from "./run-workflow-phase";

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
      },
      allowPositionals: true,
      strict: true,
    });
    const phaseArg = positionals[0];
    if (!values.root || positionals.length !== 1 || !["prepare", "generate", "evaluate"].includes(phaseArg ?? "")) {
      throw new Error("Invalid CLI arguments");
    }
    const root = resolve(values.root);
    process.chdir(root);

    if (phaseArg === "prepare") {
      const artifactOutputPath = process.env.GITHUB_ACTIONS === "true" || process.env.GITHUB_OUTPUT !== undefined
        ? (process.env.GITHUB_OUTPUT ?? null)
        : null;
      await prepareEvaluationAssets({
        root,
        artifactOutputPath,
        signal: controller.signal,
      });
      return;
    }

    const phase = phaseArg === "generate" ? "generation" : "evaluation";
    const evidence = await collectWorkflowPhase({
      root,
      phase,
      signal: controller.signal,
    });
    console.log(JSON.stringify({
      event: "summary_phase_finished",
      phase,
      status: evidence.status,
    }));
    if (evidence.status !== "complete") {
      process.exitCode = 1;
    }
  } catch (error) {
    if (error instanceof WorkflowError) {
      console.log(JSON.stringify(error.error));
    } else {
      console.log(JSON.stringify({ event: "summary_phase_failed", reason: "invalid_run_setup" }));
    }
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
}

if (import.meta.main) {
  await main();
}
