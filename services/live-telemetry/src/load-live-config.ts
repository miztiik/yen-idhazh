/** Which committed bounds govern the live telemetry API? */
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";

export const LIVE_CONFIG_VERSION = "2026-12-23" as const;
export const LIVE_CONFIG_PATH = "config/live-telemetry.json";

const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);

export const LiveConfigSchema = z.strictObject({
  version: z.literal(LIVE_CONFIG_VERSION),
  max_request_bytes: PositiveCountSchema.max(65536),
  max_response_bytes: PositiveCountSchema.max(65536),
  body_read_timeout_ms: TimeoutSchema,
  git_timeout_ms: TimeoutSchema,
  logging: z.strictObject({
    level: z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]),
    max_event_bytes: PositiveCountSchema.max(65536),
  }),
}).meta({
  version: LIVE_CONFIG_VERSION,
  readCompatibility: "current_only; operational bounds live separately from config/hono-server.json",
  changelog: [{ version: LIVE_CONFIG_VERSION, change: "Declare live telemetry API bounds." }],
});
export type LiveConfig = z.infer<typeof LiveConfigSchema>;

export async function loadLiveConfig(path: string | URL): Promise<LiveConfig> {
  return LiveConfigSchema.parse(await Bun.file(path).json());
}
