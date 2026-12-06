/** Load and validate committed operational bounds, Git committer identity, and push-retry settings. */
import { constants } from "node:buffer";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { PositiveCountSchema } from "@idhazh/common-contracts";
import { PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import type { PushRetry, SafePersistDataCommitter } from "@idhazh/data-delivery";

export const DATA_DELIVERY_SERVICE_CONFIG_VERSION = "2026-12-06" as const;
const BytesSchema = PositiveCountSchema.max(constants.MAX_LENGTH - 1);
const TimeoutSchema = PositiveCountSchema.max(2 ** 31 - 1);

export const DataDeliveryServiceConfigSchema = z.strictObject({
  version: z.literal(DATA_DELIVERY_SERVICE_CONFIG_VERSION),
  max_request_bytes: BytesSchema,
  body_read_timeout_ms: TimeoutSchema,
  max_control_bytes: BytesSchema,
  max_message_chars: PositiveCountSchema.max(1000),
}).meta({
  version: DATA_DELIVERY_SERVICE_CONFIG_VERSION,
  readCompatibility: "current_only; operational bounds live separately from config/hono-server.json",
  changelog: [
    { version: DATA_DELIVERY_SERVICE_CONFIG_VERSION, change: "Declare standardized data-delivery HTTP request and control bounds." },
  ],
});
export type DataDeliveryServiceConfig = z.infer<typeof DataDeliveryServiceConfigSchema>;

export type LoadedDataDeliveryConfig = {
  service: DataDeliveryServiceConfig;
  committer: SafePersistDataCommitter;
  retry: PushRetry;
};

export async function loadDataDeliveryServiceConfig(root: string): Promise<DataDeliveryServiceConfig> {
  const raw = await readFile(join(root, "config", "data-delivery-service.json"), "utf8");
  return DataDeliveryServiceConfigSchema.parse(JSON.parse(raw));
}

export async function loadDataDeliveryConfig(root: string): Promise<LoadedDataDeliveryConfig> {
  const [service, committerRaw, retryRaw] = await Promise.all([
    loadDataDeliveryServiceConfig(root),
    readFile(join(root, "config", "data-delivery.json"), "utf8"),
    readFile(join(root, "config", "push-retry.json"), "utf8"),
  ]);
  return {
    service,
    committer: SafePersistDataCommitterSchema.parse(JSON.parse(committerRaw)),
    retry: PushRetrySchema.parse(JSON.parse(retryRaw)),
  };
}
