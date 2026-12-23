/** Own one publication API child for one command, with private readiness and native health. */
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { capturePagesFailure, PagesTaskError } from "./capture-pages-failure";
import { GET_PAGES_HEALTH_PATH } from "./declare-api-paths";
import { PagesHealthSchema } from "./declare-publication-contracts";
import type { PagesConfig } from "./load-pages-config";
import { readPagesDiagnostic } from "./read-pages-diagnostic";
import { PagesApiStartupSchema, PagesStartupFailureSchema, readPagesApiIdentity } from "./read-pages-startup";
import type { PagesApiStartup } from "./read-pages-startup";

export async function supervisePagesTask<T>(input: {
  root: string;
  startup: PagesApiStartup;
  config: PagesConfig;
  signal?: AbortSignal;
  request: (origin: string, signal: AbortSignal) => Promise<T>;
}): Promise<T> {
  const startup = PagesApiStartupSchema.parse(input.startup);
  const failure = capturePagesFailure();
  return superviseApiTask({
    root: input.root,
    startup,
    kind: "TYPESCRIPT_API",
    failure,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
    serverEntry: fileURLToPath(new URL("./serve-pages-publication.ts", import.meta.url)),
    supervision: startup.server.supervision,
    maxControlBytes: input.config.max_request_bytes,
    evidenceSchema: createServerEvidenceSchema(z.never()),
    decodeDiagnostic: readPagesDiagnostic,
    ready: async (message, pid, signal) => {
      const failed = PagesStartupFailureSchema.safeParse(message);
      if (failed.success) throw new PagesTaskError(failed.data.code, failed.data.message);
      const readiness = await readApiReadiness({
        message, signal, kind: "TYPESCRIPT_API", failure,
        expected: readPagesApiIdentity(startup, pid), server: startup.server, context: startup.run.context,
      });
      const response = await fetch(new URL(GET_PAGES_HEALTH_PATH, readiness.origin), {
        signal, headers: writeTraceContext(startup.run.context), redirect: "error",
      });
      const health = PagesHealthSchema.parse(await readOwnedResponse(response, input.config.max_response_bytes));
      if (response.status !== 200 || health.limits.max_request_bytes !== input.config.max_request_bytes) {
        throw new PagesTaskError("TYPESCRIPT_API_READY_IDENTITY", "Publication health did not match its committed bounds");
      }
      return readiness;
    },
    request: (origin, signal) => input.request(origin, signal),
  });
}
