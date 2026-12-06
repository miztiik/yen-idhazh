/** Which request, startup, health, and confirmation contracts govern standardized data delivery? */
import { z } from "zod";
import { DeliveryPathSchema, SafePersistDataResultSchema } from "@idhazh/data-delivery";
import type { SafePersistDataResult } from "@idhazh/data-delivery";
import { ApiHostStartupSchema, ApiReadySchema, PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";
import { DATA_DELIVERY_API_DATE } from "./declare-api-paths";

const BROAD_STATE_PREFIXES = new Set(["state", "state/raw", "state/compact"]);

export const PermittedPathsSchema = z.array(DeliveryPathSchema).min(1).superRefine((paths, ctx) => {
  if (new Set(paths).size !== paths.length) {
    ctx.addIssue({ code: "custom", message: "Permitted paths must be unique" });
  }
  for (const [index, path] of paths.entries()) {
    if (BROAD_STATE_PREFIXES.has(path)) {
      ctx.addIssue({ code: "custom", path: [index], message: "Broad state permissions are refused" });
    }
  }
});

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

export const DataDeliveryStartupSchema = z.strictObject({
  ...ApiHostStartupSchema.shape,
  group: z.literal("delivery"),
  nonce: z.uuid(),
  source_root: PrivatePathSchema,
  permitted_paths: PermittedPathsSchema,
});
export type DataDeliveryStartup = z.infer<typeof DataDeliveryStartupSchema>;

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
