/** Which authenticated Actions records belong to one named independent Digest attempt? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import {
  DigestArtifactReferenceSchema, DigestShardOutcomeSchema,
  type DigestArtifactReference,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { z } from "zod";
import type { readDigestActionsArtifacts } from "./read-digest-actions-artifacts";

export type DigestHandoffActions = Pick<ReturnType<typeof readDigestActionsArtifacts>, "json" | "list" | "readZip">;
type Stage = "plan" | "work";
type AttemptReference = Pick<DigestArtifactReference, "run_id" | "attempt">;

const id = z.int().positive();
const instant = z.iso.datetime({ precision: 0 });
const repositoryIdentity = z.object({ id, full_name: z.string() });
const Run = z.object({
  id, run_attempt: id, head_sha: CommitShaSchema, head_branch: z.string(), path: z.string(),
  event: z.literal("workflow_dispatch"), status: z.string(), conclusion: DigestShardOutcomeSchema.nullable(),
  run_started_at: instant, repository: repositoryIdentity, head_repository: repositoryIdentity,
});
const Job = z.object({
  id, run_id: id, run_attempt: id.optional(), name: z.string(), head_sha: CommitShaSchema,
  status: z.string(), conclusion: DigestShardOutcomeSchema.nullable(),
  started_at: instant.nullable(), completed_at: instant.nullable(),
});
const Artifact = z.object({
  id, name: z.string(), digest: z.string().regex(/^sha256:[0-9a-f]{64}$/u), created_at: instant,
  expired: z.literal(false), workflow_run: z.object({
    id, repository_id: id, head_repository_id: id, head_branch: z.string(), head_sha: CommitShaSchema,
  }),
});

export function digestStageArtifactName(stage: Stage, ref: AttemptReference) {
  return `digest-${stage}-${ref.run_id}-${ref.attempt}`;
}

export function digestShardArtifactName(ref: AttemptReference, shard: number) {
  return `items-${shard}-${ref.run_id}-${ref.attempt}`;
}

export function digestReceiptsArtifactName(ref: AttemptReference, shard: number) {
  return `work-receipts-${shard}-${ref.run_id}-${ref.attempt}`;
}

export function createDigestHandoffActions(input: {
  actions: DigestHandoffActions;
  repository: string;
  defaultBranch: string;
}) {
  const { actions, repository, defaultBranch } = input;
  const runPath = (ref: AttemptReference) => `actions/runs/${ref.run_id}`;
  async function readAttempt(ref: AttemptReference, stage: Stage, sealing = false) {
    const endpoint = `${runPath(ref)}/attempts/${ref.attempt}`;
    const run = Run.parse(await actions.json(endpoint));
    if (String(run.id) !== ref.run_id || run.run_attempt !== ref.attempt
      || run.path !== `.github/workflows/digest-${stage}.yml` || run.head_branch !== defaultBranch
      || run.repository.full_name.toLowerCase() !== repository.toLowerCase()
      || run.head_repository.full_name.toLowerCase() !== repository.toLowerCase()
      || run.repository.id !== run.head_repository.id
      || (sealing ? run.status !== "in_progress"
        : run.status !== "completed" || (run.conclusion !== "success" && (stage === "plan" || run.conclusion !== "failure")))) {
      throw new Error("Digest attempt is not an allowed execution of this workflow and ref");
    }
    const jobs = await actions.list(`${endpoint}/jobs`, "jobs");
    if (jobs.entries.length !== jobs.total_count) throw new Error("Incomplete Digest attempt jobs");
    const entries = new Map<string, z.infer<typeof Job>>();
    const ids = new Set<number>();
    for (const raw of jobs.entries) {
      const job = Job.parse(raw);
      if (job.run_id !== run.id || (job.run_attempt !== undefined && job.run_attempt !== run.run_attempt)
        || job.head_sha !== run.head_sha || entries.has(job.name) || ids.has(job.id)) {
        throw new Error("Job does not identify this Digest attempt");
      }
      entries.set(job.name, job);
      ids.add(job.id);
    }
    function terminalJob(name: string) {
      const job = entries.get(name);
      if (job === undefined || job.status !== "completed" || job.conclusion === null) {
        throw new Error("Digest attempt is missing a terminal job");
      }
      return { ...job, conclusion: job.conclusion };
    }
    function workJobs(dispatchCount: number) {
      const matrix = [...entries.keys()].filter(name => /^work \(\d+\)$/u.test(name));
      if (matrix.length !== dispatchCount) throw new Error("Work attempt jobs do not match the sealed Plan matrix");
      return Array.from({ length: dispatchCount }, (_, shard) => terminalJob(`work (${shard})`));
    }
    function artifactReference(raw: unknown, name: string, job: ReturnType<typeof terminalJob>) {
      const artifact = Artifact.parse(raw);
      const owner = artifact.workflow_run;
      if (artifact.name !== name || owner.id !== run.id || owner.repository_id !== run.repository.id
        || owner.head_repository_id !== run.head_repository.id || owner.head_sha !== run.head_sha
        || owner.head_branch !== run.head_branch || job.started_at === null || job.completed_at === null
        || artifact.created_at < run.run_started_at || artifact.created_at < job.started_at
        || artifact.created_at > job.completed_at) {
        throw new Error("Archive does not belong to the named Digest attempt job");
      }
      return DigestArtifactReferenceSchema.parse({
        run_id: String(run.id), attempt: run.run_attempt,
        artifact_id: String(artifact.id), archive_sha256: artifact.digest.slice("sha256:".length),
      });
    }
    async function verifyArtifact(exact: DigestArtifactReference, name: string, job: ReturnType<typeof terminalJob>) {
      const found = artifactReference(await actions.json(`actions/artifacts/${exact.artifact_id}`), name, job);
      if (!sameDigestArtifact(found, exact)) throw new Error("Archive metadata differs from the exact Digest artifact reference");
    }
    return { revision: run.head_sha, terminalJob, workJobs, artifactReference, verifyArtifact };
  }
  return { readAttempt, listArtifacts: (ref: AttemptReference) => actions.list(`${runPath(ref)}/artifacts`, "artifacts") };
}

export function sameDigestArtifact(left: DigestArtifactReference, right: DigestArtifactReference) {
  return left.run_id === right.run_id && left.attempt === right.attempt
    && left.artifact_id === right.artifact_id && left.archive_sha256 === right.archive_sha256;
}
