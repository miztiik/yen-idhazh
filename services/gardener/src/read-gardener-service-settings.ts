/** Which committed bounds does the Gardener's private HTTP service keep to? */
import { constants } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const GARDENER_SERVICE_SETTINGS_VERSION = "2026-12-21" as const;
const BytesSchema = PositiveCountSchema.max(constants.MAX_LENGTH - 1);
// A timer cannot hold a longer delay than this.
const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);

export const GardenerServiceSettingsSchema = z.strictObject({
  version: z.literal(GARDENER_SERVICE_SETTINGS_VERSION),
  max_request_bytes: BytesSchema.describe("The largest command body the child reads."),
  max_response_bytes: BytesSchema.describe("The largest reply, readiness line or schema document either side reads."),
  body_timeout_ms: TimeoutSchema.describe("How long the child waits for a command body to arrive."),
  plan_timeout_ms: TimeoutSchema.describe("How long the owner waits for the plan reply."),
  max_event_bytes: BytesSchema.describe("The largest runner event file the owner reads."),
}).meta({
  version: GARDENER_SERVICE_SETTINGS_VERSION,
  readCompatibility: "current_only; the owner and its child read one committed file at one commit",
  changelog: [{ version: GARDENER_SERVICE_SETTINGS_VERSION, change: "Declare the Gardener service's request, reply, timeout and event-file bounds." }],
});
export type GardenerServiceSettings = z.infer<typeof GardenerServiceSettingsSchema>;

/** Read `config/gardener-service.json` under `root`, the checkout. The input is one named file. */
export async function readGardenerServiceSettings(root: string): Promise<GardenerServiceSettings> {
  return GardenerServiceSettingsSchema.parse(JSON.parse(await readFile(join(root, "config", "gardener-service.json"), "utf8")));
}
