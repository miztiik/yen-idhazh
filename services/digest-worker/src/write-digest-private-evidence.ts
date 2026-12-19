/** Retain the exact scored text under the existing evidence identity. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import type { EvalRow } from "@idhazh/common-contracts/schemas/eval-row";
import { z } from "zod";
import { serializeDigestWorkerJson } from "./serialize-digest-worker-json";

export const EvidenceItemSchema = z.strictObject({
  version: z.literal("2026-09-13T22:00"),
  url_key: z.string().regex(/^[0-9a-f]{64}$/u),
  output_digest: z.string().regex(/^[0-9a-f]{64}$/u),
  scorer_version: z.string().min(1),
  date: z.string().min(1),
  run_id: z.string().min(1),
  item_id: z.string().min(1),
  source_url: z.string().min(1),
  title: z.string().nullable(),
  source_digest: z.string().regex(/^[0-9a-f]{64}$/u),
  premise: z.string(),
  summary: z.string(),
}).superRefine((item, context) => {
  if (item.source_digest !== digest(item.premise)) {
    context.addIssue({ code: "custom", path: ["source_digest"], message: "source_digest must match premise" });
  }
});

function digest(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export async function writeDigestPrivateEvidence(input: {
  directory: string;
  row: EvalRow;
  premise: string;
  summary: string;
}): Promise<void> {
  const row = EvalRowSchema.parse(input.row);
  const sourceDigest = digest(input.premise);
  if (row.source_digest !== sourceDigest) throw new Error("Digest evidence premise differs from the scored source");
  const evidence = EvidenceItemSchema.parse({
    version: "2026-09-13T22:00",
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
  const name = digest([row.url_key, row.output_digest, row.scorer_version].join("|"));
  await writeAtomically(join(input.directory, `${name}.json`),
    new TextEncoder().encode(serializeDigestWorkerJson(evidence)));
}
