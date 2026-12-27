/** Retain the exact scored text under the existing evidence identity. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import {
  EVIDENCE_ITEM_VERSION, EvidenceItemSchema, evidenceName,
} from "@idhazh/common-contracts/schemas/evidence-item";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";

export async function writeDigestPrivateEvidence(input: {
  directory: string;
  row: EvalRow;
  premise: string;
  summary: string;
}): Promise<void> {
  const row = EvalRowSchema.parse(input.row);
  const sourceDigest = createHash("sha256").update(input.premise, "utf8").digest("hex");
  if (row.source_digest !== sourceDigest) throw new Error("Digest evidence premise differs from the scored source");
  const evidence = EvidenceItemSchema.parse({
    version: EVIDENCE_ITEM_VERSION,
    url_key: row.url_key,
    output_digest: row.output_digest,
    scorer_version: row.scorer_version,
    date: row.date,
    run_id: row.run_id,
    item_id: row.item_id,
    source_url: row.source_url,
    title: row.title,
    source_digest: sourceDigest,
    premise: input.premise,
    summary: input.summary,
  });
  await writeAtomically(join(input.directory, evidenceName(row)),
    new TextEncoder().encode(serializeDigestWorkerJson(evidence)));
}
