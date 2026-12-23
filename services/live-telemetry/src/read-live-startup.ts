/** Which private controls start a live telemetry listener in its own checkout? */
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

export const LIVE_STARTUP_VERSION = "2026-12-23" as const;

export const LiveApiStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("live-telemetry"),
  nonce: z.uuid(),
  // Where a run record is written, and whether it is delivered to main. Never set by a request.
  state_root: PrivatePathSchema,
  deliver: z.boolean(),
}).meta({
  version: LIVE_STARTUP_VERSION,
  readCompatibility: "current_only; private startup configures the live telemetry listener",
  changelog: [{ version: LIVE_STARTUP_VERSION, change: "Declare private startup controls for the live telemetry listener." }],
});
export type LiveApiStartup = z.infer<typeof LiveApiStartupSchema>;

export const LiveStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

export function readLiveApiIdentity(startup: LiveApiStartup, pid: number) {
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
