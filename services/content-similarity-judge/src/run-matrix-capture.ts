/** How does a hosted job run one comparison capture from its command line, and report what stopped it? */
import { parseArgs } from "node:util";
import { HostHardwareRowSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import type { MatrixSliceRun } from "./capture-matrix-slice";
import { CanaryMatrixInputSchema, type MatrixResult } from "./declare-canary-matrix";
import { MatrixProofFailure } from "./prove-matrix-thinking";

export type MatrixCapture = MatrixSliceRun & { output: string; signal: AbortSignal; config: string | undefined };

export async function runMatrixCapture(capture: (run: MatrixCapture) => Promise<MatrixResult>) {
  const { values } = parseArgs({ options: {
    input: { type: "string" }, model: { type: "string" }, slice: { type: "string" },
    config: { type: "string" }, output: { type: "string" }, host: { type: "string" },
  } });
  const { input, model, slice, config, output, host } = values;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    if (process.env.GITHUB_ACTIONS !== "true" || !input || !model || !slice || !output || !host
      || !process.env.GITHUB_RUN_ID || !process.env.GITHUB_RUN_ATTEMPT) throw new Error("Comparison inference requires hosted CI inputs");
    const result = await capture({
      input: CanaryMatrixInputSchema.parse(await Bun.file(input).json()), model, slice: Number(slice), config, output,
      host: HostHardwareRowSchema.parse(await Bun.file(host).json()),
      runId: process.env.GITHUB_RUN_ID, attempt: Number(process.env.GITHUB_RUN_ATTEMPT), signal: stop.signal,
    });
    const pending = result.slots.filter(slot => slot.reading.state === "not_started").length;
    if (pending) {
      writeLogLine(`The capture deadline left ${pending} of ${result.slots.length} cases not started; add slices.`);
      process.exitCode = 1;
    }
  } catch (error) {
    writeEventLine({ event: "canary_matrix_failed", proof: error instanceof MatrixProofFailure ? error.proof : null,
      check: error instanceof MatrixProofFailure ? error.check : null,
      error: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message.slice(0, 500) : null });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", cancel);
    process.off("SIGINT", cancel);
  }
}
