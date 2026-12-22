/** Seal terminal Work jobs and the exact artifact IDs emitted by this attempt. */
import { createRootContext } from "@idhazh/common-contracts";
import {
  DIGEST_STAGE_EVIDENCE_VERSION, DigestWorkEvidenceSchema, type DigestArtifactReference, type DigestSelectionEvidence,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import {
  createDigestHandoffActions, digestReceiptsArtifactName, digestShardArtifactName,
} from "../../digest-publisher/src/read-digest-handoff-actions";
import type { DigestHandoffBinding } from "../../digest-publisher/src/resolve-digest-artifact-inputs";

function referenceOrNull(bind: () => DigestArtifactReference): DigestArtifactReference | null {
  try {
    return bind();
  } catch {
    return null;
  }
}

export async function writeDigestWorkIndex(input: DigestHandoffBinding & {
  plan: {
    ref: DigestArtifactReference;
    seal: DigestSelectionEvidence;
    assignedShards: ReadonlySet<number | null>;
  };
  work: { run_id: string; attempt: number; revision: string };
}) {
  const actions = createDigestHandoffActions(input);
  const { work, plan } = input;
  const attempt = await actions.readAttempt(work, "work", true);
  if (attempt.revision !== work.revision || plan.ref.run_id === work.run_id) {
    throw new Error("Index writer differs from the authenticated independent Work attempt");
  }
  const jobs = attempt.workJobs(plan.seal.dispatch_count);
  const inventory = await actions.listArtifacts(work);
  if (inventory.entries.length !== inventory.total_count) throw new Error("Incomplete Work artifact inventory");
  const slots = new Map(jobs.map((job, shard) => [digestShardArtifactName(work, shard), { job, shard }]));
  const receiptSlots = new Map(jobs.map((job, shard) => [digestReceiptsArtifactName(work, shard), { job, shard }]));
  const artifacts = new Map<number, DigestArtifactReference>();
  const receipts = new Map<number, DigestArtifactReference | null>();
  for (const entry of inventory.entries) {
    if (typeof entry !== "object" || entry === null || !("name" in entry) || typeof entry.name !== "string") {
      throw new Error("Work artifact has no platform name");
    }
    const receiptSlot = receiptSlots.get(entry.name);
    if (receiptSlot !== undefined) {
      // Receipts are evidence: an ambiguous or unbound archive leaves its shard without one.
      receipts.set(receiptSlot.shard, receipts.has(receiptSlot.shard) ? null : referenceOrNull(() =>
        attempt.artifactReference(entry, entry.name as string, receiptSlot.job)));
      continue;
    }
    const slot = slots.get(entry.name);
    if (slot === undefined) continue;
    if (artifacts.has(slot.shard)) throw new Error("Work attempt has multiple artifacts for one shard");
    artifacts.set(slot.shard, attempt.artifactReference(entry, entry.name, slot.job));
  }
  const { date, trace, selection_sha256 } = plan.seal;
  const index = DigestWorkEvidenceSchema.parse({
    version: DIGEST_STAGE_EVIDENCE_VERSION,
    date, selection_sha256, plan: plan.ref,
    writer: {
      run_id: `${date}-${work.run_id}`, attempt: work.attempt, git_sha: work.revision,
      pipeline_name: "digest", job: "seal-work", task_name: "seal-work", shard: 0, producer: "services.digest_worker",
    },
    trace: createRootContext({ links: [{ traceId: trace.traceId, spanId: trace.spanId }] }),
    shards: jobs.map((job, shard) => {
      const artifact = artifacts.get(shard) ?? null;
      if (artifact === null && job.conclusion === "success" && plan.assignedShards.has(shard)) {
        throw new Error("Missing assigned successful worker archive");
      }
      return { shard, outcome: job.conclusion, artifact, receipts: receipts.get(shard) ?? null };
    }),
  });
  return index;
}
