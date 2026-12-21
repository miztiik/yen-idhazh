/** Which CLI entrypoint validates saved evaluation receipts and publishes the Markdown report? */
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { publishEvaluationReport } from "./collect-evaluation-results";

function main(): void {
  try {
    const { values, positionals } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        root: { type: "string" },
      },
      allowPositionals: false,
      strict: true,
    });
    if (!values.root || positionals.length > 0) {
      throw new Error("Invalid report CLI arguments");
    }
    const root = resolve(values.root);
    const { status } = publishEvaluationReport(root, process.env);
    console.log(JSON.stringify({ event: "summary_report_created", status }));
    process.exitCode = status === "complete" ? 0 : 1;
  } catch (error) {
    const reason = error instanceof Error && error.message === "SUMMARY_SIZE_EXCEEDED"
      ? "summary_size_exceeded"
      : "invalid_report_input";
    console.log(JSON.stringify({ event: "summary_report_failed", reason }));
    process.exitCode = 1;
  }
}

if (import.meta.main) {
  main();
}
