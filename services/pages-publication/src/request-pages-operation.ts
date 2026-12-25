/** How does a workflow step call one operation on a fresh publication API? */
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { PagesTaskError } from "./capture-pages-failure";
import { PagesRefusalSchema } from "./declare-publication-contracts";
import { loadPagesConfig, PAGES_CONFIG_PATH } from "./load-pages-config";
import { supervisePagesTask } from "./supervise-pages-task";

export type StepEnvironment = Readonly<Record<string, string | undefined>>;

export async function requestPagesOperation<Result>(input: {
  root: string;
  env: StepEnvironment;
  path: string;
  body: unknown;
  result: z.ZodType<Result>;
  record?: Readonly<{ stateRoot: string; deliver: boolean }>;
}): Promise<Result> {
  const [server, config] = await Promise.all([
    loadHonoSettings(input.root, "pages-publication"), loadPagesConfig(`${input.root}/${PAGES_CONFIG_PATH}`),
  ]);
  const context = createRootContext();
  return supervisePagesTask({
    root: input.root, config,
    startup: {
      group: "pages-publication", nonce: randomUUID(), server, directory: "backend/var/pages-publication",
      state_root: input.record?.stateRoot ?? "state", deliver: input.record?.deliver ?? false,
      run: {
        run_id: input.env.GITHUB_RUN_ID ?? "local", attempt: Number(input.env.GITHUB_RUN_ATTEMPT ?? "1"),
        started_at: new Date().toISOString(), context,
      },
    },
    request: async (origin, signal) => {
      const response = await fetch(new URL(input.path, origin), {
        method: "POST", signal, redirect: "error",
        headers: { "Content-Type": "application/json", ...writeTraceContext(context) },
        body: JSON.stringify(input.body),
      });
      const reply = await readOwnedResponse(response, config.max_response_bytes);
      if (response.status !== 200) {
        const code = PagesRefusalSchema.parse(reply).code;
        throw new PagesTaskError(code, `${code}: the publication API refused the command`);
      }
      return input.result.parse(reply);
    },
  });
}

export function reportTaskFailure(error: unknown): void {
  const code = error instanceof PagesTaskError ? error.code : "PAGES_TASK_FAILED";
  writeLogLine(`::error title=Pages publication::${code}`);
}
