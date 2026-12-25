/** Which files did one Work shard seal for Assembly to deliver? */
import { z } from "zod";
import { WriterIdentitySchema } from "./envelope.schema";
import { FileIdSchema, Sha256Schema } from "./primitives";

export const WORK_RECEIPTS_MANIFEST_VERSION = "2026-12-21" as const;
export const WORK_RECEIPTS_MANIFEST_FILE = "work-receipts-manifest.json";
export const WORK_TRACE_SCOPE = "traces";

export const WorkReceiptsManifestSchema = z.strictObject({
  version: z.literal(WORK_RECEIPTS_MANIFEST_VERSION),
  date: z.iso.date(),
  writer: WriterIdentitySchema.safeExtend({
    pipeline_name: z.literal("digest"),
    job: z.literal("work"),
    task_name: z.literal("work"),
  }),
  files: z.array(z.strictObject({
    scope: z.string().trim().min(1).max(128),
    file_id: FileIdSchema.nullable(),
    sha256: Sha256Schema,
  })).min(1),
}).superRefine((manifest, context) => {
  const scopes = new Set<string>();
  for (const [index, file] of manifest.files.entries()) {
    if ((file.file_id === null) !== (file.scope === WORK_TRACE_SCOPE)) {
      context.addIssue({ code: "custom", path: ["files", index, "file_id"], message: "Only the trace file has no file id" });
    }
    if (scopes.has(file.scope)) {
      context.addIssue({ code: "custom", path: ["files", index, "scope"], message: "A shard seals one file per scope" });
    }
    scopes.add(file.scope);
  }
}).meta({
  version: WORK_RECEIPTS_MANIFEST_VERSION,
  readCompatibility: "current_only; accept only the dated manifest, never infer an older one",
  changelog: [{ version: WORK_RECEIPTS_MANIFEST_VERSION, change: "Declare the files one Work shard seals for Assembly by scope, file id and SHA-256." }],
});
export type WorkReceiptsManifest = z.infer<typeof WorkReceiptsManifestSchema>;
