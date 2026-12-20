/** Declare the private, invocation-only exchange for completed main writes. */
import { z } from "zod";
import {
  DeliveryPathSchema,
  DeliveryPermittedPathsSchema,
  GitBaselineSchema,
  GitObjectIdSchema,
  PreparedDeliveryBatchSchema,
  PushRetrySchema,
  SafePersistDataCommitterSchema,
  Sha256Schema,
  permitsDeliveryTarget,
} from "./safe-persist-data-contract";

export const MainDeliveryInputSchema = z.strictObject({
  authority: z.strictObject({
    write_permissions: DeliveryPermittedPathsSchema,
    delete_permissions: DeliveryPermittedPathsSchema,
    committer: z.union([SafePersistDataCommitterSchema, z.strictObject({ unavailable: z.string().min(1) })]),
    retry: PushRetrySchema,
    task_key: z.string().min(1),
    max_pushes: z.number().int().positive().optional(),
  }),
  request: z.strictObject({
    source_tip: GitObjectIdSchema,
    message: z.string().trim().min(1),
    writes: z.array(z.strictObject({
      path: DeliveryPathSchema,
      sha256: Sha256Schema,
      immutable: z.literal(true),
      baseline: GitBaselineSchema.nullable(),
    })),
    deletions: z.tuple([]),
  }),
}).superRefine(({ authority, request }, context) => {
  for (const [index, write] of request.writes.entries()) {
    if (!permitsDeliveryTarget(write.path, authority.write_permissions)
      || (write.baseline !== null && write.baseline.oid.length !== request.source_tip.length)) {
      context.addIssue({ code: "custom", path: ["request", "writes", index], message: "Invalid write authority or baseline" });
    }
  }
  const batch = PreparedDeliveryBatchSchema.safeParse({
    base_commit: request.source_tip,
    operations: mainWriteOperations(request.writes),
  });
  if (!batch.success) {
    context.addIssue({ code: "custom", path: ["request", "writes"], message: "Writes must name distinct, disjoint files" });
  }
});

export function mainWriteOperations(writes: readonly { path: string; sha256: string }[]) {
  return writes.map(({ path, sha256 }) => ({ kind: "add" as const, path, source_path: path, sha256 }));
}

export const MainDeliveryResultSchema = z.strictObject({
  status: z.enum([
    "landed", "already-on-main", "no-changes", "stale", "lost", "integrity-refused", "refused", "preparation-failure",
  ]),
  candidate: GitObjectIdSchema.nullable(),
  base: GitObjectIdSchema.nullable(),
  observed_tip: GitObjectIdSchema.nullable(),
  push_count: z.number().int().nonnegative(),
  refusal_paths: z.array(DeliveryPathSchema),
  prepared: z.literal(false),
  detail: z.string(),
}).refine(result => (result.candidate === null) === (result.base === null)
  && (result.candidate === null) === (result.push_count === 0)
  && (result.status !== "landed" || (result.candidate !== null && result.observed_tip !== null)),
"Publication proof must bind actual pushes to their candidate and parent");

export type MainDeliveryResult = z.infer<typeof MainDeliveryResultSchema>;
