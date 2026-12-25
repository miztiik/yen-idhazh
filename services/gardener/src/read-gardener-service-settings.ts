/** Which committed bounds does the Gardener's private HTTP service keep to? */
import { constants } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { z } from "zod";

export const GARDENER_SERVICE_SETTINGS_VERSION = "2026-12-22" as const;
const BytesSchema = PositiveCountSchema.max(constants.MAX_LENGTH - 1);
// A timer cannot hold a longer delay than this.
const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);

// An estimate, not a measurement (Guardrail 10): a shard job is cancelled at 20 minutes, and one that has not answered
// by 18 has hung, so its owner stops the child and says so while the job still has time to. Where a wake's shards
// really end is in the committed run times, and this moves when they say so.
export const DEFAULT_SHARD_TIMEOUT_MS = 18 * 60 * 1000;

export const GardenerServiceSettingsSchema = z.strictObject({
  version: z.literal(GARDENER_SERVICE_SETTINGS_VERSION),
  max_request_bytes: BytesSchema.describe("The largest command body the child reads."),
  max_response_bytes: BytesSchema.describe("The largest reply, readiness line or schema document either side reads."),
  body_timeout_ms: TimeoutSchema.describe("How long the child waits for a command body to arrive."),
  plan_timeout_ms: TimeoutSchema.describe("How long the owner waits for the plan reply."),
  shard_timeout_ms: TimeoutSchema.default(DEFAULT_SHARD_TIMEOUT_MS)
    .describe("How long the shard owner waits for a shard, from starting its child to the reply, before it stops the child and ends as timed out."),
  history_check_timeout_ms: TimeoutSchema.describe("How long the history check's owner waits for the reply."),
  history_rewrite_timeout_ms: TimeoutSchema.describe("How long the history rewrite's owner waits for the reply before it stops the child."),
  max_diagnostic_bytes: BytesSchema.describe("The most of git's own words one history rewrite keeps in its diagnostics file."),
  max_event_bytes: BytesSchema.describe("The largest runner event file the owner reads."),
}).meta({
  version: GARDENER_SERVICE_SETTINGS_VERSION,
  readCompatibility: "current_only; the owner and its child read one committed file at one commit",
  changelog: [
    {
      version: GARDENER_SERVICE_SETTINGS_VERSION,
      change: "Add shard_timeout_ms, the history check and rewrite waits and max_diagnostic_bytes.",
      why: "A hung child is stopped in time, and git's own words are kept in a bounded file.",
    },
    { version: "2026-12-21", change: "Declare the Gardener service's request, reply, timeout and event-file bounds." },
  ],
});
export type GardenerServiceSettings = z.infer<typeof GardenerServiceSettingsSchema>;

// The committed file, from the repository root: its place in the repository's layout, not a knob.
export const GARDENER_SERVICE_SETTINGS_FILE = "config/gardener-service.json";

/** Read `config/gardener-service.json` under `root`, the checkout. The input is one named file. */
export async function readGardenerServiceSettings(root: string): Promise<GardenerServiceSettings> {
  return GardenerServiceSettingsSchema.parse(JSON.parse(await readFile(join(root, ...GARDENER_SERVICE_SETTINGS_FILE.split("/")), "utf8")));
}
