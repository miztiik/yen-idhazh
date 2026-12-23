/** How does the workflow learn whether these inputs already have a confirmed snapshot? */
import { NAME_LIVE_DELIVERY_PATH } from "./declare-api-paths";
import { LIVE_CONTRACT_VERSION, NameLiveDeliveryResultSchema } from "./declare-live-contracts";
import { reportTaskFailure, requestLiveOperation } from "./request-live-operation";
import type { StepEnvironment } from "./request-live-operation";

/** Prints the `key=` step output; prints nothing when a new build is required. */
export async function runNameLiveDelivery(root: string, env: StepEnvironment): Promise<string> {
  const result = await requestLiveOperation({
    root, env, path: NAME_LIVE_DELIVERY_PATH, body: { version: LIVE_CONTRACT_VERSION },
    result: NameLiveDeliveryResultSchema,
  });
  return result.key === null ? "" : `key=${result.key}\n`;
}

if (import.meta.main) {
  try {
    process.stdout.write(await runNameLiveDelivery(process.cwd(), process.env));
  } catch (error) {
    reportTaskFailure(error);
    process.exitCode = 1;
  }
}
