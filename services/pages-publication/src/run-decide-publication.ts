/** How does a workflow step ask for one publication decision and write its step outputs? */
import { DECIDE_PUBLICATION_PATH } from "./declare-api-paths";
import {
  DecidePublicationRequestSchema, DecidePublicationResultSchema, PAGES_CONTRACT_VERSION,
} from "./declare-publication-contracts";
import type { DecidePublicationResult } from "./declare-publication-contracts";
import { reportTaskFailure, requestPagesOperation } from "./request-pages-operation";
import type { StepEnvironment } from "./request-pages-operation";

export async function runDecidePublication(root: string, env: StepEnvironment): Promise<DecidePublicationResult> {
  const body = DecidePublicationRequestSchema.parse({
    version: PAGES_CONTRACT_VERSION,
    event_name: env.EVENT_NAME,
    tip: env.TIP,
    dispatched_ref: env.DISPATCHED_REF,
    default_branch: env.DEFAULT_BRANCH,
    repository: env.GITHUB_REPOSITORY,
  });
  return requestPagesOperation({ root, env, path: DECIDE_PUBLICATION_PATH, body, result: DecidePublicationResultSchema });
}

export function formatStepOutputs(result: DecidePublicationResult): string {
  return [
    `ref=${result.ref}`,
    `publish=${result.publish}`,
    `reason=${result.reason}`,
    `reason_code=${result.reason_code}`,
  ].join("\n") + "\n";
}

if (import.meta.main) {
  try {
    process.stdout.write(formatStepOutputs(await runDecidePublication(process.cwd(), process.env)));
  } catch (error) {
    reportTaskFailure(error);
    process.exitCode = 1;
  }
}
