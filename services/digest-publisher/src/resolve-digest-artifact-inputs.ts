/** How are exactly one sealed Plan and one indexed Work attempt admitted without discovery or substitution? */
import { isDeepStrictEqual } from "node:util";
import {
  DIGEST_MODEL_OBSERVATION_SELECTION_VERSION, DIGEST_SELECTION_FILE, DigestArtifactReferenceSchema, SELECTION_EVIDENCE_FILE,
  DigestWorkEvidenceSchema, WORK_EVIDENCE_FILE, type DigestArtifactReference,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { readSealedDigestSelection } from "@idhazh/common-contracts/read-sealed-digest-selection";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type { DigestWorkerMembers } from "../../../backend/digest-publication/src/read-digest-worker-items";
import {
  createDigestHandoffActions, digestReceiptsArtifactName, digestShardArtifactName, digestStageArtifactName,
  sameDigestArtifact, type DigestHandoffActions,
} from "./read-digest-handoff-actions";
import type { WorkEvidenceSource } from "./admit-work-receipts";
import type { DigestArchiveLimits } from "./read-digest-actions-artifacts";
import { readRetainedArchive } from "./read-retained-archive";
import { verifyRetainedArchive } from "./restore-digest-inputs";

export type DigestHandoffLimits = DigestArchiveLimits & {
  maxExpandedBytes: number; maxFileBytes: number; maxMembers: number;
};
export type DigestHandoffBinding = {
  actions: DigestHandoffActions; repository: string; defaultBranch: string;
};

export class DigestPlanMismatch extends Error {
  constructor(message = "Work evidence names a different Plan or selection") { super(message); }
}

function json(bytes: Uint8Array) {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

export function createDigestHandoffReader(input: DigestHandoffBinding & {
  limits: DigestHandoffLimits; signal: AbortSignal;
}) {
  const { actions, signal, limits } = input;
  const { readAttempt } = createDigestHandoffActions(input);
  let remainingBytes = limits.maxExpandedBytes;
  let remainingMembers = limits.maxMembers;
  async function readArchive(ref: DigestArtifactReference, expected?: readonly string[]) {
    signal.throwIfAborted();
    const artifact = { id: Number(ref.artifact_id), digest: `sha256:${ref.archive_sha256}` };
    const archive = await actions.readZip(artifact);
    verifyRetainedArchive(artifact, archive);
    const read = await readRetainedArchive(archive, {
      maxExpandedBytes: remainingBytes, maxFileBytes: limits.maxFileBytes, maxMembers: remainingMembers,
    }, undefined, signal);
    remainingBytes -= read.expandedBytes;
    remainingMembers -= read.members;
    if (expected !== undefined && (read.files.size !== expected.length || expected.some(name => !read.files.has(name)))) {
      throw new Error("Digest stage archive does not contain exactly its declared members");
    }
    return read.files;
  }

  async function readPlan(value: DigestArtifactReference) {
    const ref = DigestArtifactReferenceSchema.parse(value);
    const plan = await readAttempt(ref, "plan");
    const job = plan.terminalJob("plan-feed-ingestion");
    if (job.conclusion !== "success") throw new Error("Plan job did not succeed");
    await plan.verifyArtifact(ref, digestStageArtifactName("plan", ref), job);
    const files = await readArchive(ref, [SELECTION_EVIDENCE_FILE, DIGEST_SELECTION_FILE]);
    const bytes = files.get(DIGEST_SELECTION_FILE)!;
    const { seal, selection } = readSealedDigestSelection(bytes, json(files.get(SELECTION_EVIDENCE_FILE)!));
    if (seal.writer.run_id !== `${seal.date}-${ref.run_id}`
      || seal.writer.attempt !== ref.attempt || seal.writer.git_sha !== plan.revision) {
      throw new Error("Plan seal writer differs from the authenticated Plan attempt");
    }
    return { ref, bytes, seal, selection };
  }

  async function readHandoff(refs: { plan: DigestArtifactReference; work: DigestArtifactReference }) {
    const workRef = DigestArtifactReferenceSchema.parse(refs.work);
    const plan = await readPlan(refs.plan);
    if (plan.ref.run_id === workRef.run_id) throw new Error("Plan and Work must be independent executions");
    const work = await readAttempt(workRef, "work");
    const indexJob = work.terminalJob("seal-work");
    if (indexJob.conclusion !== "success") throw new Error("Work index job did not succeed");
    await work.verifyArtifact(workRef, digestStageArtifactName("work", workRef), indexJob);
    const files = await readArchive(workRef, [WORK_EVIDENCE_FILE]);
    const index = DigestWorkEvidenceSchema.parse(json(files.get(WORK_EVIDENCE_FILE)!));
    if (!sameDigestArtifact(plan.ref, index.plan) || index.selection_sha256 !== plan.seal.selection_sha256
      || index.date !== plan.seal.date) throw new DigestPlanMismatch();
    const dispatchCount = plan.seal.dispatch_count;
    if (index.writer.run_id !== `${index.date}-${workRef.run_id}`
      || index.writer.attempt !== workRef.attempt || index.writer.git_sha !== work.revision
      || index.shards.length !== dispatchCount) throw new Error("Work index differs from its authenticated attempt or Plan matrix");
    const jobs = work.workJobs(dispatchCount);
    const assigned = new Set(plan.selection.articles.map(article => article.worker_assignment));
    const completedShards: DigestWorkerMembers[] = [];
    for (const { shard, outcome, artifact } of index.shards) {
      const job = jobs[shard]!;
      if (job.conclusion !== outcome) throw new Error("Work index outcome differs from its terminal job");
      if (artifact === null) {
        if (outcome === "success" && assigned.has(shard)) throw new Error("Missing assigned successful worker archive");
        continue;
      }
      await work.verifyArtifact(artifact, digestShardArtifactName(workRef, shard), job);
      const members = [...await readArchive(artifact)].map(([name, bytes]) => ({ name, bytes }));
      if (outcome === "success" && assigned.has(shard) && !members.some(member => member.name.endsWith(".article.json"))) {
        throw new Error("Assigned successful worker archive has no article output");
      }
      completedShards.push({ artifact_name: `items-${shard}`, shard, members });
    }
    if (assigned.size > 0 && !completedShards.some(shard =>
      shard.members.some(member => member.name.endsWith(".article.json")))) throw new Error("No retained worker output");
    // Receipts are evidence: one that cannot be verified or fetched costs only its own shard's evidence.
    const receiptArchives = new Map<number, Uint8Array>();
    let receiptsUnavailable = false;
    for (const { shard, receipts } of index.shards) {
      if (receipts === null) continue;
      try {
        await work.verifyArtifact(receipts, digestReceiptsArtifactName(workRef, shard), jobs[shard]!);
        const archive = { id: Number(receipts.artifact_id), digest: `sha256:${receipts.archive_sha256}` };
        const bytes = await actions.readZip(archive);
        verifyRetainedArchive(archive, bytes);
        receiptArchives.set(shard, bytes);
      } catch {
        signal.throwIfAborted();
        receiptsUnavailable = true;
      }
    }
    const admission = admitDigestInput({
      source: { runId: workRef.run_id, attempt: workRef.attempt, revision: work.revision },
      planSource: { runId: plan.ref.run_id, attempt: plan.ref.attempt, revision: plan.seal.writer.git_sha },
      faithfulnessRequested: plan.seal.controls.faithfulness,
      selection: plan.selection, dispatchCount, accountingDate: index.date, completedShards,
    });
    if (plan.seal.version === DIGEST_MODEL_OBSERVATION_SELECTION_VERSION) {
      const expected = plan.seal.controls.model_observation;
      const inputs = admission.workers.inputs;
      const observed = inputs?.model_observation;
      if (observed === undefined
        ? expected.files.length > 1 || (inputs !== null && inputs.model_sha256 !== expected.files[0].content_id.digest)
        : !isDeepStrictEqual(observed, expected)) {
        throw new DigestPlanMismatch("Verified Work model observation is missing or differs from the sealed Plan");
      }
    }
    const { traceId: planTrace, spanId: planSpan } = plan.seal.trace;
    const { traceId: workTrace, spanId: workSpan } = index.trace;
    const workEvidence: WorkEvidenceSource = {
      receipts: { archives: receiptArchives, unavailable: receiptsUnavailable },
      run: { runId: index.writer.run_id, attempt: workRef.attempt, date: index.date },
      revision: work.revision,
    };
    return {
      admission, workEvidence,
      links: [{ traceId: planTrace, spanId: planSpan }, { traceId: workTrace, spanId: workSpan }],
    };
  }
  return { readPlan, readHandoff };
}
