/** Which private controls start a track-topics listener, and which model bindings does it hold? */
import { z } from "zod";
import { ApiHostStartupSchema, ApiReadySchema, enabledModules, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

export const TRACK_TOPICS_STARTUP_VERSION = "2026-12-27" as const;

export const TrackTopicsStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("track-topics"),
  nonce: z.uuid(),
  encoder_binding: PrivatePathSchema.nullable(),
}).meta({
  version: TRACK_TOPICS_STARTUP_VERSION,
  readCompatibility: "current_only; private startup configures one track-topics listener",
  changelog: [
    { version: TRACK_TOPICS_STARTUP_VERSION, change: "Drop the model folder: the topic fit saves no model." },
    { version: "2026-12-24", change: "Name the folder the fitted model is saved in." },
    { version: "2026-12-23", change: "Declare private startup controls for track-topics." },
  ],
});
export type TrackTopicsStartup = z.infer<typeof TrackTopicsStartupSchema>;

export const TrackTopicsStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

export function readTrackTopicsIdentity(startup: TrackTopicsStartup, pid: number) {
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
