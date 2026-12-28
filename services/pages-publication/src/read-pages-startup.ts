/** Which private controls start a publication listener in its own checkout? */
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

export const PAGES_STARTUP_VERSION = "2026-12-23T14:30" as const;

export const PagesApiStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("pages-publication"),
  nonce: z.uuid(),
  // Where a record is written, and whether it is delivered to main. Never set by a request.
  state_root: PrivatePathSchema,
  deliver: z.boolean(),
}).meta({
  version: PAGES_STARTUP_VERSION,
  readCompatibility: "current_only; private startup configures the publication listener",
  changelog: [
    { version: PAGES_STARTUP_VERSION, change: "Name the record's ledger root and whether it is delivered." },
    { version: "2026-12-23", change: "Declare private startup controls for the publication listener." },
  ],
});
export type PagesApiStartup = z.infer<typeof PagesApiStartupSchema>;

export const PagesStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

export function readPagesApiIdentity(startup: PagesApiStartup, pid: number) {
  return ApiReadySchema.parse({
    event: "typescript_api_ready",
    nonce: startup.nonce,
    pid,
    port: startup.server.port,
    group: startup.group,
    modules: enabledModules(startup.group),
    enabled: true,
  });
}
