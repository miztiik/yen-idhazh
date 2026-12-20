/** Which selected worker outputs belong to the authenticated source attempt? */
import { z } from "zod";
import { CommitShaSchema, DateStampSchema } from "@idhazh/common-contracts";
import {
  readDigestWorkerItems,
  type DigestWorkerMembers,
} from "./read-digest-worker-items";

const SourceSchema = z.strictObject({
  runId: z.string().regex(/^[1-9][0-9]*$/),
  attempt: z.int().positive(),
  revision: CommitShaSchema,
});

export function admitDigestInput(input: {
  source: z.input<typeof SourceSchema>;
  planSource?: z.input<typeof SourceSchema>;
  faithfulnessRequested?: boolean;
  selection: unknown;
  dispatchCount: number;
  accountingDate: string;
  completedShards: readonly DigestWorkerMembers[];
}) {
  const source = SourceSchema.parse(input.source);
  const plan = input.planSource === undefined ? source : SourceSchema.parse(input.planSource);
  const accountingDate = DateStampSchema.parse(input.accountingDate);
  const workers = readDigestWorkerItems({
    selection: input.selection, dispatchCount: input.dispatchCount,
    accountingDate, completedShards: input.completedShards,
    ...(input.planSource === undefined ? {} : {
      workExecution: { runId: `${accountingDate}-${source.runId}`, attempt: source.attempt },
    }),
  });
  if (workers.selection.run_id !== `${accountingDate}-${plan.runId}`
    || workers.selection.attempt !== plan.attempt
    || workers.selection.producer_sha !== plan.revision) {
    throw new Error("Selection does not identify the authenticated source attempt");
  }
  return { source, accountingDate, workers, faithfulnessRequested: input.faithfulnessRequested };
}

export type AdmittedDigestInput = ReturnType<typeof admitDigestInput>;
