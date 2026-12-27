/** Which committed settings govern the state snapshot service? */
import { join } from "node:path";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { ListenerAddressSchema } from "@idhazh/serve-pipeline-apis/settings";

export const STATE_CONFIG_VERSION = "2026-12-27" as const;
export const STATE_CONFIG_PATH = "config/persist-state.json";

export const StateConfigSchema = z.strictObject({
  version: z.literal(STATE_CONFIG_VERSION),
  release_tag: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  // A broken head falls back to the snapshot before it, so at least two are kept.
  snapshots_kept: z.int().min(2).max(10),
  // Megabytes of 1,000,000 bytes; a larger download is reported, not refused.
  warn_download_mb: PositiveCountSchema,
  listener: ListenerAddressSchema,
  max_request_bytes: PositiveCountSchema.max(65536),
  body_read_timeout_ms: PositiveCountSchema.max(2 ** 31 - 1),
}).meta({
  version: STATE_CONFIG_VERSION,
  readCompatibility: "current_only; the service and its settings change together",
  changelog: [{ version: STATE_CONFIG_VERSION, change: "Declare state snapshot settings." }],
});
export type StateConfig = z.infer<typeof StateConfigSchema>;

export async function loadStateConfig(root: string): Promise<StateConfig> {
  return StateConfigSchema.parse(await Bun.file(join(root, STATE_CONFIG_PATH)).json());
}
