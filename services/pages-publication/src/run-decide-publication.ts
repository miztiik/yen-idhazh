/** How does a workflow step ask a fresh publication API for one decision and write its step outputs? */
import { randomUUID } from "node:crypto";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PagesTaskError } from "./capture-pages-failure";
import { DECIDE_PUBLICATION_PATH } from "./declare-api-paths";
import {
  DecidePublicationRequestSchema, DecidePublicationResultSchema, PAGES_CONTRACT_VERSION, PagesRefusalSchema,
} from "./declare-publication-contracts";
import type { DecidePublicationResult } from "./declare-publication-contracts";
import { loadPagesConfig, PAGES_CONFIG_PATH } from "./load-pages-config";
import { supervisePagesTask } from "./supervise-pages-task";

export type StepEnvironment = Readonly<Record<string, string | undefined>>;

export async function runDecidePublication(root: string, env: StepEnvironment): Promise<DecidePublicationResult> {
  const request = DecidePublicationRequestSchema.parse({
    version: PAGES_CONTRACT_VERSION,
    event_name: env.EVENT_NAME,
    tip: env.TIP,
    dispatched_ref: env.DISPATCHED_REF,
    default_branch: env.DEFAULT_BRANCH,
    repository: env.GITHUB_REPOSITORY,
  });
  const [server, config] = await Promise.all([
    loadHonoSettings(root, "pages-publication"), loadPagesConfig(`${root}/${PAGES_CONFIG_PATH}`),
  ]);
  const context = createRootContext();
  return supervisePagesTask({
    root, config,
    startup: {
      group: "pages-publication", nonce: randomUUID(), server, directory: "backend/var/pages-publication",
      run: {
        run_id: env.GITHUB_RUN_ID ?? "local", attempt: Number(env.GITHUB_RUN_ATTEMPT ?? "1"),
        started_at: new Date().toISOString(), context,
      },
    },
    request: async (origin, signal) => {
      const response = await fetch(new URL(DECIDE_PUBLICATION_PATH, origin), {
        method: "POST", signal, redirect: "error",
        headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
        body: JSON.stringify(request),
      });
      const reply = await readOwnedResponse(response, config.max_response_bytes);
      if (response.status !== 200) {
        const code = PagesRefusalSchema.parse(reply).code;
        throw new PagesTaskError(code, `${code}: the publication decision was refused`);
      }
      return DecidePublicationResultSchema.parse(reply);
    },
  });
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
    const code = error instanceof PagesTaskError ? error.code : "PAGES_TASK_FAILED";
    process.stderr.write(`::error title=Pages publication::${code}\n`);
    process.exitCode = 1;
  }
}
