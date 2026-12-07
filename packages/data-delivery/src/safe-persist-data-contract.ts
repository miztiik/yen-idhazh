/** Declare allowed delivery paths, one private verified batch, and publication outcomes. */
import { z } from "zod";

function isRelativePath(value: string): boolean {
  const parts = value.split("/");
  return value === parts.join("/")
    && !value.startsWith("/")
    && !value.includes("\\")
    && !value.includes(":")
    && !/[\u0000-\u001f\u007f]/.test(value)
    && ![...value].some(character => "*?[]!^".includes(character))
    && parts.every(part => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

export const DeliveryPathSchema = z.string().min(1).refine(isRelativePath, "Expected a canonical relative path");

export const DeliveryPermittedPathsSchema = z.array(DeliveryPathSchema).superRefine((paths, context) => {
  if (new Set(paths).size !== paths.length) {
    context.addIssue({ code: "custom", message: "Permitted paths must be unique" });
  }
  for (const [index, path] of paths.entries()) {
    if (["state", "state/raw", "state/compact"].includes(path)) {
      context.addIssue({ code: "custom", path: [index], message: "Broad state permissions are refused" });
    }
  }
});

export function permitsDeliveryTarget(target: string, scopes: readonly string[]): boolean {
  return scopes.some(scope => target === scope || target.startsWith(`${scope}/`));
}

const GitObjectIdSchema = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
export const DELIVERY_FILE_MODE = "100644";
const GitBaselineSchema = z.strictObject({
  mode: z.literal(DELIVERY_FILE_MODE),
  oid: GitObjectIdSchema,
});

export const VerifiedDeliveryBatchSchema = z.strictObject({
  base_commit: GitObjectIdSchema,
  files: z.array(z.strictObject({
    source_path: DeliveryPathSchema,
    target_path: DeliveryPathSchema,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    replacement_baseline: GitBaselineSchema.nullable().optional(),
  })).min(1),
}).superRefine((batch, context) => {
  const targets = new Set(batch.files.map(file => file.target_path));
  if (targets.size !== batch.files.length
    || new Set(batch.files.map(file => file.source_path)).size !== batch.files.length) {
    context.addIssue({ code: "custom", path: ["files"], message: "Verified source and target paths must each be unique" });
  }
  for (const [index, file] of batch.files.entries()) {
    const issue = (field: string, message: string) =>
      context.addIssue({ code: "custom", path: ["files", index, field], message });
    const parts = file.target_path.split("/");
    for (let count = 1; count < parts.length; count++) {
      if (targets.has(parts.slice(0, count).join("/"))) {
        issue("target_path", "Verified targets must not contain one another");
        break;
      }
    }
    if (file.replacement_baseline && file.replacement_baseline.oid.length !== batch.base_commit.length) {
      issue("replacement_baseline", "Baseline object ID must use the selected commit's object format");
    }
  }
});
export type VerifiedDeliveryBatch = z.infer<typeof VerifiedDeliveryBatchSchema>;

const PositiveSecondsSchema = z.number().finite().positive();
export const PushRetrySchema = z.strictObject({
  deadline_seconds: z.record(z.string(), PositiveSecondsSchema)
    .refine(deadlines => Object.hasOwn(deadlines, "default"), "deadline_seconds.default is required"),
  base_step_seconds: PositiveSecondsSchema,
  ceiling_seconds: PositiveSecondsSchema,
  ceiling_after: z.number().int().positive(),
}).superRefine((retry, context) => {
  if (retry.base_step_seconds > retry.ceiling_seconds) {
    context.addIssue({ code: "custom", path: ["base_step_seconds"], message: "Must not exceed ceiling_seconds" });
  }
});
export type PushRetry = z.infer<typeof PushRetrySchema>;

const FileSchema = z.strictObject({
  sourcePath: DeliveryPathSchema,
  targetPath: DeliveryPathSchema,
});

const CommonInput = {
  sourceRoot: z.string().min(1),
  files: z.array(FileSchema),
  permittedPaths: DeliveryPermittedPathsSchema,
};

export const SafePersistDataCommitterSchema = z.strictObject({
  name: z.string().trim().min(1).refine(value => !/[\r\n]/.test(value), "Committer name must be one line"),
  email: z.email(),
});

const GitInputSchema = z.strictObject({
  ...CommonInput,
  destination: z.strictObject({
    kind: z.literal("git"),
    repository: z.string().min(1),
  }),
  committer: SafePersistDataCommitterSchema,
  message: z.string().trim().min(1),
  retry: PushRetrySchema,
  verifiedBatch: VerifiedDeliveryBatchSchema.optional(),
});

const ArtifactDirectoryInputSchema = z.strictObject({
  ...CommonInput,
  destination: z.strictObject({
    kind: z.literal("artifact-directory"),
    directory: z.string().min(1),
  }),
});

export const SafePersistDataInputSchema = z.union([
  GitInputSchema,
  ArtifactDirectoryInputSchema,
]).superRefine((input, context) => {
  const targets = input.files.map(file => file.targetPath);
  if (new Set(targets).size !== targets.length) {
    context.addIssue({ code: "custom", path: ["files"], message: "Target paths must be unique" });
  }
  for (const [index, file] of input.files.entries()) {
    if (!permitsDeliveryTarget(file.targetPath, input.permittedPaths)) {
      context.addIssue({
        code: "custom",
        path: ["files", index, "targetPath"],
        message: "Target is outside independently declared permissions",
      });
    }
  }
  if ("verifiedBatch" in input && input.verifiedBatch !== undefined) {
    const expected = new Map(input.verifiedBatch.files.map(file => [file.target_path, file.source_path]));
    if (input.files.length !== expected.size || input.files.some(file => expected.get(file.targetPath) !== file.sourcePath)) {
      context.addIssue({ code: "custom", path: ["files"], message: "Request must match the complete verified batch" });
    }
  }
});

const GitResultSchema = z.strictObject({
  destination: z.literal("git"),
  status: z.enum(["landed", "already-on-main", "no-changes"]),
  commit: z.string().regex(/^[a-f0-9]{40,64}$/).nullable(),
  files: z.number().int().nonnegative(),
  paths: z.array(DeliveryPathSchema),
}).superRefine((result, context) => {
  if ((result.status === "no-changes") !== (result.commit === null)) {
    context.addIssue({ code: "custom", message: "Commit identity must match the delivery status" });
  }
  if ((result.status === "no-changes") !== (result.files === 0)
    || new Set(result.paths).size !== result.files) {
    context.addIssue({ code: "custom", message: "Git delivery status, file count and paths must agree" });
  }
});

const ArtifactResultSchema = z.strictObject({
  destination: z.literal("artifact-directory"),
  status: z.enum(["written", "already-present", "no-changes"]),
  files: z.number().int().nonnegative(),
  paths: z.array(DeliveryPathSchema),
}).superRefine((result, context) => {
  if ((result.status === "no-changes") !== (result.files === 0)
    || new Set(result.paths).size !== result.files) {
    context.addIssue({ code: "custom", message: "Artifact delivery status, file count and paths must agree" });
  }
});

export const SafePersistDataResultSchema = z.discriminatedUnion("destination", [
  GitResultSchema,
  ArtifactResultSchema,
]);

export type SafePersistDataInput = z.infer<typeof SafePersistDataInputSchema>;
export type SafePersistDataResult = z.infer<typeof SafePersistDataResultSchema>;
export type SafePersistDataCommitter = z.infer<typeof SafePersistDataCommitterSchema>;
