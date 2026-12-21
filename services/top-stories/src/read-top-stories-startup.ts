/** Which private controls start a Top stories listener without feed or machine inputs? */
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

export const TOP_STORIES_STARTUP_VERSION = "2026-12-19" as const;

export const TopStoriesApiStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("top-stories"),
  nonce: z.uuid(),
  config_path: PrivatePathSchema.optional(),
}).meta({
  version: TOP_STORIES_STARTUP_VERSION,
  readCompatibility: "current_only; private startup configures the Top stories listener",
  changelog: [
    { version: TOP_STORIES_STARTUP_VERSION, change: "Identify the Top stories listener by its own group." },
    { version: "2026-12-05", change: "Declare private startup controls for the Top stories listener." },
  ],
});
export type TopStoriesApiStartup = z.infer<typeof TopStoriesApiStartupSchema>;

export const TopStoriesApiStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

export function readTopStoriesApiIdentity(startup: TopStoriesApiStartup, pid: number) {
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
