/** How are one guardrails task's verified result and telemetry files delivered, and which failure does the caller see first? */
import { join } from "node:path";
import { deliverDataOverHttp } from "@idhazh/data-delivery-api/client";
import type { PersistedLedgerFile } from "@idhazh/ledger-file-writer";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { verifyGuardrailsDeliveryFiles } from "../src/verify-guardrails-outputs";
import type { GuardrailsExecutionIdentity, GuardrailsMode } from "../src/verify-guardrails-outputs";

/**
 * A verification or delivery failure never hides the task's own failure, and the task's failure never
 * stops verified telemetry from being delivered. Without `commit` the files are verified and not landed.
 */
export async function deliverGuardrailsFiles(input: {
  root: string;
  directory: string;
  stateRoot: string;
  date: string;
  mode: GuardrailsMode;
  execution: GuardrailsExecutionIdentity;
  run: ServerRun;
  files: readonly PersistedLedgerFile[];
  hostUnitId: string | null;
  taskError: { cause: unknown } | undefined;
  commit: boolean;
  message: string;
}): Promise<{ delivery: unknown; targets: string[] }> {
  let delivery: unknown = null;
  let targets: string[] = [];
  let deliveryError: unknown;

  if (input.files.length > 0) {
    try {
      const verified = await verifyGuardrailsDeliveryFiles({
        stateRoot: input.stateRoot,
        configRoot: join(input.root, "config"),
        date: input.date,
        mode: input.mode,
        execution: input.execution,
        files: input.files,
        expectedHostUnitId: input.hostUnitId,
      });
      targets = verified.files.map(file => file.target_path);
      if (input.commit && verified.files.length > 0) {
        delivery = await deliverDataOverHttp({
          root: input.root,
          directory: input.directory,
          sourceRoot: input.stateRoot,
          permittedPaths: verified.permittedPaths,
          files: verified.files,
          message: input.message,
          run: input.run,
        });
      }
    } catch (error) {
      deliveryError = error;
    }
  }

  if (input.taskError !== undefined) {
    if (deliveryError !== undefined) {
      throw new AggregateError(
        [input.taskError.cause, deliveryError],
        "Guardrails execution failed and telemetry delivery also failed",
      );
    }
    throw input.taskError.cause;
  }
  if (deliveryError !== undefined) {
    throw deliveryError;
  }
  return { delivery, targets };
}
