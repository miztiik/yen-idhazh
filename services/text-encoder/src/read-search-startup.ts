/** Read a private, versioned startup packet before the search encoder opens a listener. */
import { ApiHostStartupSchema, ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import type { HttpChildFailurePolicy } from "@idhazh/serve-pipeline-apis/child-failure";
import { z } from "zod";
import { SEARCH_GROUP, SEARCH_VERSION, SearchBindingSchema } from "./declare-search-contracts";

export const SearchStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  version: z.literal(SEARCH_VERSION), group: z.literal(SEARCH_GROUP), nonce: z.uuid(),
  lease: SearchBindingSchema.shape.lease,
}).meta({
  version: SEARCH_VERSION,
  readCompatibility: "current_only; private parent and child advance together",
  changelog: [{ version: SEARCH_VERSION, change: "Capture the private lease the search encoder serves." }],
});
export type SearchStartup = z.infer<typeof SearchStartupSchema>;

export function readSearchApiIdentity(startup: SearchStartup, pid: number) {
  return ApiReadySchema.parse({
    event: "typescript_api_ready", nonce: startup.nonce, pid, port: startup.server.port,
    group: startup.group, modules: enabledModules(startup.group), enabled: true,
  });
}

export class SearchTaskError extends Error {
  constructor(readonly code: string, cause?: unknown) {
    super(`Search encoder task failed (${code})`, { cause });
  }
}

export const StartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"), code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
});

export function searchFailurePolicy(): HttpChildFailurePolicy<SearchTaskError> {
  const capture = (error: unknown, cancelled = false) => error instanceof SearchTaskError ? error
    : new SearchTaskError(cancelled ? "SEARCH_CANCELLED" : "SEARCH_TASK_FAILED", error);
  return {
    create: (code, _message, cause) => new SearchTaskError(code, cause),
    capture,
    async retainCleanup(error, close) {
      try { await close(); }
      catch (cleanup) { return new SearchTaskError(error.code, new AggregateError([error, cleanup])); }
      return error;
    },
    startup(error) {
      const retained = capture(error);
      return { error: retained, packet: StartupFailureSchema.parse({
        event: "typescript_api_startup_failed", code: retained.code,
      }) };
    },
    describe: error => ({ code: capture(error).code }),
  };
}
