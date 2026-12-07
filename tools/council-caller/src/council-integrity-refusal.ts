/** What body-free mismatch may a Council shard bind to its own terminal events? */
import { z } from "zod";
import { CouncilCellSchema, FileBytesSchema, PreparedCellIdentitySchema } from "@idhazh/common-contracts";
import type { CouncilCell } from "@idhazh/common-contracts";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { councilDestination, councilShardSlots, measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { readCouncilIntegrityBytes, verifyIntegrityTerminals } from "./council-integrity-terminals";

const VERSION = "2026-12-06";
export type FileBytes = z.infer<typeof FileBytesSchema>;
const CouncilIntegrityEvidenceSchema = z.strictObject({
  cause: z.enum(["ready-receipt-bytes", "prepared-input-bytes", "worker-output-bytes", "worker-output-owner"]),
  expected: FileBytesSchema,
  observed: FileBytesSchema,
}).refine(({ expected, observed }) => !sameFileBytes(expected, observed));
export type CouncilIntegrityEvidence = z.infer<typeof CouncilIntegrityEvidenceSchema>;

const IntegrityClaim = z.strictObject({
  writer: z.literal("judge"),
  identity: PreparedCellIdentitySchema,
  trial: z.boolean(),
  evidence: CouncilIntegrityEvidenceSchema,
});
export const CouncilIntegrityRefusalSchema = IntegrityClaim.extend({
  version: z.literal(VERSION),
  events: FileBytesSchema,
}).meta({
  version: VERSION,
  changelog: [{ version: VERSION, change: "Bind witnessed Council shard integrity refusals to admission and terminal bytes." }],
  readCompatibility: "current_only; absent or unverified refusal receipts do not authorize a veto",
});
export type CouncilIntegrityRefusal = z.infer<typeof CouncilIntegrityRefusalSchema>;

export type CouncilIntegrityWitness = { cell: CouncilCell; trial: boolean; preparationSha256: string; evidence: CouncilIntegrityEvidence };
const claimFor = ({ cell, trial, preparationSha256, evidence }: CouncilIntegrityWitness) => IntegrityClaim.parse({
  writer: "judge", identity: { ...CouncilCellSchema.parse(cell), preparation_sha256: preparationSha256 }, trial, evidence,
});
const encode = (object: object) => Buffer.from(JSON.stringify(object), "utf8");

export function sameFileBytes(left: FileBytes, right: FileBytes) {
  return left.size_bytes === right.size_bytes && left.sha256 === right.sha256;
}

export class CouncilIntegrityMismatch extends Error {
  readonly evidence: CouncilIntegrityEvidence;

  constructor(evidence: CouncilIntegrityEvidence) {
    super("Council shard witnessed a byte or owner mismatch");
    this.name = "CouncilIntegrityMismatch";
    this.evidence = CouncilIntegrityEvidenceSchema.parse(evidence);
  }
}

export function measureCouncilIntegrityOwner(identity: z.input<typeof PreparedCellIdentitySchema>): FileBytes {
  return measureBytes(encode(PreparedCellIdentitySchema.parse(identity)));
}

// The ordinary body-free diagnostic commits to the exact claim without changing the event protocol.
export function integrityClaimError(claim: z.infer<typeof IntegrityClaim>) {
  const { writer, identity, trial, evidence } = claim;
  return `CouncilIntegrityMismatch_${measureBytes(encode(IntegrityClaim.parse({ writer, identity, trial, evidence }))).sha256}`;
}

export function councilIntegrityDiagnostic(input: CouncilIntegrityWitness) {
  return integrityClaimError(claimFor(input));
}

export function councilIntegrityReceiptSlot(cell: CouncilCell) {
  return `integrity/${cell.judge_id}/${cell.date}/${cell.shard}.json`;
}

export async function writeCouncilIntegrityRefusal(input: CouncilIntegrityWitness & { root: string }) {
  const claim = claimFor(input);
  const { root, cell, trial } = input;
  const { bundle, event } = councilShardSlots(cell, trial);
  const events = await readCouncilIntegrityBytes(root, `${bundle}/${event}`);
  verifyIntegrityTerminals(events, cell, integrityClaimError(claim));
  const refusal = CouncilIntegrityRefusalSchema.parse({ ...claim, version: VERSION, events: measureBytes(events) });
  const target = await councilDestination(root, `${bundle}/${councilIntegrityReceiptSlot(cell)}`);
  await writeAtomically(target, encode(refusal));
}
