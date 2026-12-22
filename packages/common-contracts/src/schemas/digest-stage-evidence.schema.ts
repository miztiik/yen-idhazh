/** Which private evidence binds independent Digest stages to one selection and one Work attempt? */
import { z } from "zod";
import { WriterIdentitySchema } from "./envelope.schema";
import { OperationMetadataSchema } from "./operation-metadata.schema";
import { Sha256Schema } from "./primitives";

export const DIGEST_STAGE_EVIDENCE_VERSION = "2026-12-21" as const;
const PREVIOUS_STAGE_EVIDENCE_VERSION = "2026-12-20";
export const SELECTION_EVIDENCE_FILE = "selection-evidence.json";
export const WORK_EVIDENCE_FILE = "work-evidence.json";
export const DIGEST_SELECTION_FILE = "selected-articles.json";

const positiveId = z.string().regex(/^[1-9][0-9]*$/u).refine(value => Number.isSafeInteger(Number(value)));
export const DigestArtifactReferenceSchema = z.strictObject({
  run_id: positiveId,
  attempt: z.int().positive(),
  artifact_id: positiveId,
  archive_sha256: Sha256Schema,
});
export type DigestArtifactReference = z.infer<typeof DigestArtifactReferenceSchema>;

export const DigestWorkControlsSchema = z.strictObject({
  shard_timeout_minutes: z.int().positive(),
  faithfulness: z.boolean(),
  llama_cpp_release: z.strictObject({
    build: z.string().regex(/^b\d+$/u),
    asset: z.string(),
    sha256: Sha256Schema.nullable(),
  }).refine(release => release.asset === `llama-${release.build}-bin-ubuntu-x64.tar.gz`),
});

const version = z.literal(DIGEST_STAGE_EVIDENCE_VERSION);
const evidenceMetadata = (change: string, previous: string) => ({
  version: DIGEST_STAGE_EVIDENCE_VERSION,
  readCompatibility: "current_only; accept only the dated independent-stage evidence, never infer older evidence",
  changelog: [
    { version: DIGEST_STAGE_EVIDENCE_VERSION, change },
    { version: PREVIOUS_STAGE_EVIDENCE_VERSION, change: previous },
  ],
});

export const DigestSelectionEvidenceSchema = z.strictObject({
  version,
  date: z.iso.date(),
  writer: WriterIdentitySchema.safeExtend({
    pipeline_name: z.literal("digest"),
    job: z.literal("plan-feed-ingestion"),
    task_name: z.literal("plan-feed-ingestion"),
    shard: z.literal(0),
    producer: z.literal("feed-ingest-plan.runner"),
  }),
  trace: OperationMetadataSchema,
  selection_sha256: Sha256Schema,
  dispatch_count: z.int().positive(),
  controls: DigestWorkControlsSchema,
}).meta(evidenceMetadata(
  "Share the stage stamp with Work evidence; the shape is unchanged.",
  "Seal the planner's original selection and resolved Work controls.",
));
export type DigestSelectionEvidence = z.infer<typeof DigestSelectionEvidenceSchema>;

export const DigestShardOutcomeSchema = z.enum([
  "success", "failure", "cancelled", "timed_out", "skipped", "neutral", "action_required", "stale", "startup_failure",
]);

export const DigestWorkEvidenceSchema = z.strictObject({
  version,
  date: z.iso.date(),
  writer: WriterIdentitySchema.safeExtend({
    pipeline_name: z.literal("digest"),
    job: z.literal("seal-work"),
    task_name: z.literal("seal-work"),
    shard: z.literal(0),
    producer: z.literal("services.digest_worker"),
  }),
  trace: OperationMetadataSchema,
  plan: DigestArtifactReferenceSchema,
  selection_sha256: Sha256Schema,
  shards: z.array(z.strictObject({
    shard: z.int().nonnegative(),
    outcome: DigestShardOutcomeSchema,
    artifact: DigestArtifactReferenceSchema.nullable(),
    receipts: DigestArtifactReferenceSchema.nullable(),
  })).min(1),
}).superRefine((work, context) => {
  const ids = new Set<string>();
  for (const [index, shard] of work.shards.entries()) {
    let ordered = shard.shard === index;
    for (const artifact of [shard.artifact, shard.receipts]) {
      if (artifact === null) continue;
      ordered &&= work.writer.run_id === `${work.date}-${artifact.run_id}` && work.writer.attempt === artifact.attempt
        && !ids.has(artifact.artifact_id);
      ids.add(artifact.artifact_id);
    }
    if (!ordered) {
      context.addIssue({ code: "custom", path: ["shards", index], message: "Expected one ordered shard from this Work attempt" });
    }
  }
}).meta(evidenceMetadata(
  "Name each shard's sealed receipts archive beside its items archive.",
  "Index one Work attempt's terminal shards and exact output artifacts.",
));
export type DigestWorkEvidence = z.infer<typeof DigestWorkEvidenceSchema>;
