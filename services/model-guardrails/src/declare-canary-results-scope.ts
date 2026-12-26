/** Which roots and writer identity does a listener need to persist one run's planted-canary results? */
import { z } from "zod";
import { CommitShaSchema, JobNameSchema, PositiveCountSchema } from "@idhazh/common-contracts";
import { PrivatePathSchema } from "@idhazh/serve-pipeline-apis/startup";

/**
 * The task name the planted-canary job writes under. It is part of the writer's unit identity, so this
 * job's files stay apart from the fixed-text canary job's files under the same run id.
 */
export const PLANTED_CANARIES_TASK = "run-model-guardrails-canaries";

// The roots are fixed when the listener starts; a request can name neither a path nor any text.
export const CanaryResultsScopeSchema = z.strictObject({
  attempt: PositiveCountSchema,
  git_sha: CommitShaSchema,
  pipeline_name: JobNameSchema,
  task_name: JobNameSchema,
  planner_root: PrivatePathSchema,
  worker_items_root: PrivatePathSchema,
  worker_captures_root: PrivatePathSchema,
});
export type CanaryResultsScope = z.infer<typeof CanaryResultsScopeSchema>;

/** The same scope with each root resolved against the checkout. */
export type ResolvedCanaryResultsScope =
  Omit<CanaryResultsScope, "planner_root" | "worker_items_root" | "worker_captures_root"> & {
    plannerRoot: string;
    workerItemsRoot: string;
    workerCapturesRoot: string;
  };
