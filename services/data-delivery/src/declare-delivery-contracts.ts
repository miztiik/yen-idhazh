/** Which request, startup, health, and confirmation contracts govern standardized data delivery? */
import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  DeliveryPathSchema, DeliveryPermittedPathsSchema, permitsDeliveryTarget, SafePersistDataResultSchema,
  VerifiedDeliveryBatchSchema,
} from "@idhazh/data-delivery";
import type { SafePersistDataResult } from "@idhazh/data-delivery";
import { ApiHostStartupSchema, ApiReadySchema, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { DATA_DELIVERY_API_DATE } from "./declare-api-paths";

export type { VerifiedDeliveryBatch } from "@idhazh/data-delivery";

export const PermittedPathsSchema = DeliveryPermittedPathsSchema.min(1);

export const DeliveryFileMappingSchema = z.strictObject({
  source_path: DeliveryPathSchema,
  target_path: DeliveryPathSchema,
});
export type DeliveryFileMapping = z.infer<typeof DeliveryFileMappingSchema>;

export const PersistDataRequestSchema = z.strictObject({
  files: z.array(DeliveryFileMappingSchema).min(1).refine(
    files => new Set(files.map(file => file.target_path)).size === files.length,
    "Target paths must be unique",
  ),
  message: z.string().trim().min(1),
});
export type PersistDataRequest = z.infer<typeof PersistDataRequestSchema>;

export const DataDeliveryHealthResponseSchema = z.strictObject({
  status: z.literal("ok"),
  version: z.literal(DATA_DELIVERY_API_DATE),
  identity: ApiReadySchema,
  permitted_paths: PermittedPathsSchema,
});
export type DataDeliveryHealthResponse = z.infer<typeof DataDeliveryHealthResponseSchema>;

export const DataDeliveryScopeSchema = z.strictObject({
  permitted_paths: PermittedPathsSchema,
  verified_batch: VerifiedDeliveryBatchSchema.optional(),
}).refine(
  scope => scope.verified_batch?.files.every(file => permitsDeliveryTarget(file.target_path, scope.permitted_paths)) ?? true,
  { path: ["verified_batch", "files"], message: "Verified targets must stay within startup-pinned permissions" },
);

export const DataDeliveryStartupSchema = DataDeliveryScopeSchema.safeExtend({
  ...ApiHostStartupSchema.shape,
  group: z.literal("delivery"),
  nonce: z.uuid(),
  source_root: PrivatePathSchema,
});
export type DataDeliveryStartup = z.infer<typeof DataDeliveryStartupSchema>;

export function assertDeliveryStartupBound(startup: DataDeliveryStartup, maxControlBytes: number): void {
  if (startup.verified_batch !== undefined && Buffer.byteLength(`${JSON.stringify(startup)}\n`) > maxControlBytes) {
    throw new Error("Verified delivery startup exceeds the private control byte limit");
  }
}

export const DataDeliveryStartupFailureSchema = z.strictObject({
  event: z.literal("typescript_api_startup_failed"),
  code: z.string().regex(/^[A-Z][A-Z0-9_]*$/),
  message: z.string().min(1),
  failure: z.null().default(null),
});

export type GitDeliveryResult = Extract<SafePersistDataResult, { destination: "git" }>;

export function isGitDeliveryConfirmed(
  rawResult: unknown,
  expectedTargetPaths: readonly string[],
): rawResult is GitDeliveryResult {
  const parsed = SafePersistDataResultSchema.safeParse(rawResult);
  if (!parsed.success || parsed.data.destination !== "git") {
    return false;
  }
  const result = parsed.data;
  if (result.files !== expectedTargetPaths.length) {
    return false;
  }
  if ([...result.paths].sort().join("\n") !== [...expectedTargetPaths].sort().join("\n")) {
    return false;
  }
  if (result.status === "no-changes") {
    return expectedTargetPaths.length === 0 && result.commit === null;
  }
  return result.commit !== null;
}
