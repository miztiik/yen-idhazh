/** How does trusted startup bind publication authority to a verified checkout? */
import { z } from "zod";
import { CommitShaSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { PublishDigestRequestSchema } from "./declare-publisher-contracts";
import type { PublishDigestRequest } from "./declare-publisher-contracts";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { readPublisherPushRetry } from "./read-digest-publisher-settings";
import { verifyActionsRepository } from "./verify-actions-repository";

const ExecutionSchema = z.strictObject({
  executionId: z.string().regex(/^[1-9][0-9]*$/),
  attempt: z.int().positive(),
  job: z.literal("assemble"),
  revision: CommitShaSchema,
  writesAllowed: z.boolean(),
});

export async function preparePublisherAuthority(input: {
  repository: string;
  execution: z.input<typeof ExecutionSchema>;
  startupControl: PublisherBaseControl;
  limits: PublisherBaseLimits;
}) {
  const execution = ExecutionSchema.parse(input.execution);
  const checkout = await PublisherBaseGit.fromCheckedOutCommit(
    input.repository, execution.revision, input.startupControl, input.limits,
  );
  const origin = await checkout.readVerifiedOrigin();
  const retry = await readPublisherPushRetry(checkout);
  const budgetSeconds = retry.deadline_seconds.assemble ?? retry.deadline_seconds.default;
  if (budgetSeconds === undefined || !Number.isFinite(budgetSeconds * 1000)) {
    throw new Error("Assemble delivery deadline is invalid");
  }
  const budgetMilliseconds = budgetSeconds * 1000;

  function authorize(requestValue: PublishDigestRequest, admitted: AdmittedDigestInput) {
    const request = PublishDigestRequestSchema.parse(requestValue);
    if (request.mode === "publish" && !execution.writesAllowed) {
      throw new Error("Publisher startup does not permit writes");
    }
    const source = admitted.source;
    if (request.source === "current") {
      if (source.runId !== execution.executionId || source.attempt !== execution.attempt
        || source.revision !== execution.revision) {
        throw new Error("Current source does not match the trusted execution");
      }
    } else if (request.source === "retained" && (request.source_run_id !== source.runId || source.runId === execution.executionId)) {
      throw new Error("Retained source does not match the requested independent execution");
    } else if (request.source === "handoff" && (request.work.run_id !== source.runId || request.work.attempt !== source.attempt
      || source.runId === execution.executionId || request.plan.run_id === execution.executionId)) {
      throw new Error("Handoff source does not match the requested independent execution");
    }
    return WriterIdentitySchema.parse({
      run_id: `${admitted.workers.selection.date}-${execution.executionId}`,
      attempt: execution.attempt,
      job: execution.job,
      pipeline_name: "digest",
      task_name: execution.job,
      shard: 0,
      producer: "services.digest_publisher",
      git_sha: execution.revision,
    });
  }

  let publicationStarted = false;
  async function retainedRepository(
    identity: { serverUrl: string; repository: string }, control: PublisherBaseControl,
  ) {
    const current = await PublisherBaseGit.fromCheckedOutCommit(
      checkout.repository, checkout.commit, control, input.limits,
    );
    if (await current.readVerifiedOrigin() !== origin) {
      throw new Error("Git origin changed after Publisher startup");
    }
    return verifyActionsRepository({ origin, ...identity });
  }
  function startPublication(signal: AbortSignal): PublisherBaseControl {
    signal.throwIfAborted();
    if (publicationStarted) throw new Error("Publisher deadline already started");
    publicationStarted = true;
    return { deadline: performance.now() + budgetMilliseconds, signal };
  }

  return { repository: checkout.repository, revision: checkout.commit, authorize, retainedRepository, startPublication };
}
